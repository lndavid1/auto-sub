/**
 * main.js - ActionSubGemini CEP Extension Logic
 * Kiến trúc Đồng Bộ Hình-Tiếng Tuyệt Đối (Global Timecode Burn-in & Strict Anchor Lock):
 * - Bước 0: Xuất Proxy toàn bộ Sequence từ 00:00:00 (ENCODE_ENTIRE / workAreaType = 0) -> Chuẩn hóa 1 lần duy nhất
 *           sang proxy_stamped.mp4 (CFR 5fps + đốt Đồng Hồ Toàn Cục HH:MM:SS màu vàng lên khung hình).
 * - Bước 1: Cắt phân đoạn chuẩn xác bằng accurate seek (chunkStartSec = i * chunkLenSec) từ proxy_stamped.mp4
 *           -> Ép Gemini đọc thẳng Đồng Hồ Toàn Cục, bảo vệ mốc gốc (Strict Anchor Preservation, không co giãn/trải đều).
 * - Bước 2: Storyline Unifier (Khóa cứng 100% ID, Timestamp gốc & STRICT VISUAL ANCHOR LOCK 1-1 theo visual_action)
 *           -> Hiển thị chú thích cảnh gốc ngay trên Tab Duyệt, xuất .SRT + Chapters + Voiceover WAV PCM 48kHz.
 */

(function () {
    'use strict';

    // 1. Kiểm tra môi trường Node.js trong CEP
    const isNodeAvailable = typeof require !== 'undefined';
    if (!isNodeAvailable) {
        console.error("Node.js is not enabled in CEP! Check manifest.xml flags --enable-nodejs and --mixed-context.");
    }

    const fs = isNodeAvailable ? require('fs') : null;
    const path = isNodeAvailable ? require('path') : null;
    const https = isNodeAvailable ? require('https') : null;
    const http = isNodeAvailable ? require('http') : null;
    const child_process = isNodeAvailable ? require('child_process') : null;
    const os = isNodeAvailable ? require('os') : null;
    const urlModule = isNodeAvailable ? require('url') : null;
    const crypto = isNodeAvailable ? require('crypto') : null;

    // Khởi tạo Adobe CSInterface
    const csInterface = new CSInterface();

    // Default System Prompt: Quan sát trung thực hành động thực tế trên khung hình
    const DEFAULT_SYSTEM_PROMPT =
`You are an accurate Visual Action Recognition AI and instructional video subtitler.
Watch the video closely and generate a clear, faithful SubRip (.srt) subtitle file describing the physical actions, tool operations, and practical steps taking place on screen.

Guidelines:
1. Observe and describe every real action, tool usage, measurement, assembly, or test step accurately at the exact timestamp it happens on screen.
2. Keep descriptions natural, clear, and easy to follow.
3. Maintain chronological order and continuous numbering starting from 1.
4. Output RAW .srt format ONLY. Do NOT include markdown code fences (no \`\`\`srt or \`\`\`), no intro text, and no commentary outside the .srt entries.`;

    // System Prompt cho Khán giả Nam 65+ tại Mỹ (DIY & Tool Sharpening)
    const US_SENIOR_DIY_SYSTEM_PROMPT =
`ROLE & TARGET AUDIENCE:
You are an experienced, friendly American master craftsman writing instructional subtitles for Men aged 65+ in the United States who enjoy sharpening tools, restoring hardware, and practical workshop DIY projects.

GUIDELINES:
1. Watch the physical actions, hand movements, and tool operations in the video closely and describe each step clearly at its exact timestamp.
2. Use natural, authentic American workshop terminology (e.g., workbench, vice, bevel, burr, grit, grinding wheel, cutting edge, angle grinder, jig, guide, pass, deburr, snug it down, true it up).
3. Keep each subtitle concise, clear, and easy for seniors to read (8 to 14 words per subtitle entry).
4. Output ONLY valid SubRip (.srt) format synchronized accurately with the actions in the video. No markdown blocks and no extra commentary.`;

    // DOM Elements - General & Model
    const apiKeyInput = document.getElementById('apiKey');
    const toggleApiKeyBtn = document.getElementById('toggleApiKey');
    const getApiKeyLink = document.getElementById('getApiKeyLink');
    const modelNameInput = document.getElementById('modelName');
    const modelSuggestions = document.getElementById('modelSuggestions');
    const btnFetchModels = document.getElementById('btnFetchModels');
    const fetchSpinner = document.getElementById('fetchSpinner');
    const modelCountBadge = document.getElementById('modelCountBadge');
    const headerBadge = document.getElementById('headerBadge');
    const targetLanguageSelect = document.getElementById('targetLanguage');
    const customLanguageInput = document.getElementById('customLanguageInput');
    const personaModeSelect = document.getElementById('personaMode');
    const personaBadge = document.getElementById('personaBadge');
    const personaGroup = document.querySelector('.persona-group');
    const storyContextInput = document.getElementById('storyContext');
    const systemPromptInput = document.getElementById('systemPrompt');
    const resetPromptBtn = document.getElementById('resetPromptBtn');
    const enableFfmpegCheckbox = document.getElementById('enableFfmpeg');

    // DOM Elements - Subtitle Style & Timeline
    const autoInsertTimeline = document.getElementById('autoInsertTimeline');
    const insertModeContainer = document.getElementById('insertModeContainer');
    const insertMode = document.getElementById('insertMode');
    const subFont = document.getElementById('subFont');
    const subSize = document.getElementById('subSize');
    const subColor = document.getElementById('subColor');
    const subColorHex = document.getElementById('subColorHex');
    const subStrokeColor = document.getElementById('subStrokeColor');
    const subStrokeColorHex = document.getElementById('subStrokeColorHex');
    const subStrokeWidth = document.getElementById('subStrokeWidth');
    const subPosY = document.getElementById('subPosY');
    const maxCharsPerLine = document.getElementById('maxCharsPerLine');

    // DOM Elements - ElevenLabs TTS
    const elevenSectionCard = document.getElementById('elevenSectionCard');
    const toggleElevenSectionBtn = document.getElementById('toggleElevenSectionBtn');
    const elevenSectionBody = document.getElementById('elevenSectionBody');
    const enableElevenTts = document.getElementById('enableElevenTts');
    const elevenApiKeyInput = document.getElementById('elevenApiKey');
    const toggleElevenApiKeyBtn = document.getElementById('toggleElevenApiKey');
    const getElevenApiKeyLink = document.getElementById('getElevenApiKeyLink');
    const btnLoadElevenData = document.getElementById('btnLoadElevenData');
    const elevenFetchSpinner = document.getElementById('elevenFetchSpinner');
    const elevenQuotaBadge = document.getElementById('elevenQuotaBadge');
    const elevenQuotaBar = document.getElementById('elevenQuotaBar');
    const elevenQuotaText = document.getElementById('elevenQuotaText');
    const elevenTierTag = document.getElementById('elevenTierTag');
    const elevenVoiceIdSelect = document.getElementById('elevenVoiceId');
    const elevenVoiceCountTag = document.getElementById('elevenVoiceCountTag');
    const btnPreviewVoice = document.getElementById('btnPreviewVoice');
    const elevenModelIdSelect = document.getElementById('elevenModelId');
    const elevenModelDesc = document.getElementById('elevenModelDesc');
    const elevenStability = document.getElementById('elevenStability');
    const elevenStabilityVal = document.getElementById('elevenStabilityVal');
    const elevenSimilarity = document.getElementById('elevenSimilarity');
    const elevenSimilarityVal = document.getElementById('elevenSimilarityVal');
    const elevenStyle = document.getElementById('elevenStyle');
    const elevenStyleVal = document.getElementById('elevenStyleVal');
    const elevenSpeed = document.getElementById('elevenSpeed');
    const elevenSpeedVal = document.getElementById('elevenSpeedVal');
    const elevenSpeakerBoost = document.getElementById('elevenSpeakerBoost');
    const btnResetElevenVoice = document.getElementById('btnResetElevenVoice');

    // DOM Elements - Script Review Modal
    const btnLoadLastSession = document.getElementById('btnLoadLastSession');
    const btnReopenReviewModal = document.getElementById('btnReopenReviewModal');
    const scriptReviewModal = document.getElementById('scriptReviewModal');
    const btnReviewMinimize = document.getElementById('btnReviewMinimize');
    const reviewSelectedCount = document.getElementById('reviewSelectedCount');
    const reviewCharCount = document.getElementById('reviewCharCount');
    const reviewNewCharCount = document.getElementById('reviewNewCharCount');

    // DOM Elements - Post-Audio Mastering & Auto-Ducking (Tab 3)
    const enableVoiceMastering = document.getElementById('enableVoiceMastering');
    const enableAutoDucking = document.getElementById('enableAutoDucking');
    const duckControlsGrid = document.getElementById('duckControlsGrid');
    const duckAmountDb = document.getElementById('duckAmountDb');
    const duckAmountDbVal = document.getElementById('duckAmountDbVal');
    const duckFadeSec = document.getElementById('duckFadeSec');
    const btnReapplyAutoDucking = document.getElementById('btnReapplyAutoDucking');
    const duckReapplyHint = document.getElementById('duckReapplyHint');
    const btnReviewSelectAll = document.getElementById('btnReviewSelectAll');
    const btnReviewDeselectAll = document.getElementById('btnReviewDeselectAll');
    const btnReviewInvert = document.getElementById('btnReviewInvert');
    const randomSelectCountInput = document.getElementById('randomSelectCount');
    const btnReviewBalancedRandom = document.getElementById('btnReviewBalancedRandom');
    const btnToggleReviewVi = document.getElementById('btnToggleReviewVi');
    const reviewTimingBanner = document.getElementById('reviewTimingBanner');
    const reviewTimingBannerText = document.getElementById('reviewTimingBannerText');
    const btnFixCrampedTiming = document.getElementById('btnFixCrampedTiming');
    const reviewListContainer = document.getElementById('reviewListContainer');
    const reviewModalAlert = document.getElementById('reviewModalAlert');
    const btnReviewCancel = document.getElementById('btnReviewCancel');
    const btnReviewSubOnly = document.getElementById('btnReviewSubOnly');
    const btnReviewApproveVoice = document.getElementById('btnReviewApproveVoice');

    // DOM Elements - Action & Log
    const btnProcess = document.getElementById('btnProcess');
    const btnSpinner = document.getElementById('btnSpinner');
    const btnText = document.getElementById('btnText');
    const progressBarContainer = document.getElementById('progressBarContainer');
    const progressBarInner = document.getElementById('progressBarInner');
    const logPanel = document.getElementById('logPanel');
    const logStatusDot = document.getElementById('logStatusDot');
    const logCountBadge = document.getElementById('logCountBadge');
    const logProgressBadge = document.getElementById('logProgressBadge');
    const liveTracker = document.getElementById('liveTracker');
    const trackerDot = document.getElementById('trackerDot');
    const trackerActiveTask = document.getElementById('trackerActiveTask');
    const trackerTimer = document.getElementById('trackerTimer');
    const btnToggleTracker = document.getElementById('btnToggleTracker');
    const trackerProgressFill = document.getElementById('trackerProgressFill');
    const trackerDoneCount = document.getElementById('trackerDoneCount');
    const trackerRemainCount = document.getElementById('trackerRemainCount');
    const trackerStages = document.getElementById('trackerStages');
    const trackerChunksWrap = document.getElementById('trackerChunksWrap');
    const trackerChunksGrid = document.getElementById('trackerChunksGrid');
    const statusLog = document.getElementById('statusLog');
    const btnCopyLog = document.getElementById('btnCopyLog');
    const btnExpandLog = document.getElementById('btnExpandLog');
    const btnClearLog = document.getElementById('btnClearLog');
    const styleSectionCard = document.getElementById('styleSectionCard');
    const toggleStyleSectionBtn = document.getElementById('toggleStyleSectionBtn');
    const engineStatus = document.getElementById('engineStatus');

    // DOM Elements - 4-Tab Navigation, Quick Overview & Chapters Sub-View
    const headerElevenBadge = document.getElementById('headerElevenBadge');
    const tabReviewBadge = document.getElementById('tabReviewBadge');
    const quickChipModel = document.getElementById('quickChipModel');
    const quickChipPersona = document.getElementById('quickChipPersona');
    const quickChipVoice = document.getElementById('quickChipVoice');
    const quickGeminiModel = document.getElementById('quickGeminiModel');
    const quickPersonaName = document.getElementById('quickPersonaName');
    const quickElevenVoice = document.getElementById('quickElevenVoice');
    const quickElevenModel = document.getElementById('quickElevenModel');
    const quickElevenToggle = document.getElementById('quickElevenToggle');
    const btnQuickJumpVoice = document.getElementById('btnQuickJumpVoice');
    const btnQuickJumpSettings = document.getElementById('btnQuickJumpSettings');
    const elevenToggleStatusText = document.getElementById('elevenToggleStatusText');
    const reviewEmptyState = document.getElementById('reviewEmptyState');
    const btnEmptyGoRun = document.getElementById('btnEmptyGoRun');
    const reviewSessionPill = document.getElementById('reviewSessionPill');
    const reviewStickyFooter = document.getElementById('reviewStickyFooter');
    const subTabScriptBtn = document.getElementById('subTabScriptBtn');
    const subTabChaptersBtn = document.getElementById('subTabChaptersBtn');
    const reviewSubPillCount = document.getElementById('reviewSubPillCount');
    const chaptersSubPillCount = document.getElementById('chaptersSubPillCount');
    const reviewScriptSubview = document.getElementById('reviewScriptSubview');
    const reviewChaptersSubview = document.getElementById('reviewChaptersSubview');
    const chaptersListContainer = document.getElementById('chaptersListContainer');
    const btnCopyChapters = document.getElementById('btnCopyChapters');
    const btnReinsertChapterMarkers = document.getElementById('btnReinsertChapterMarkers');

    // Default ElevenLabs Voice Settings (Giọng kể chuyện trầm ấm)
    const DEFAULT_ELEVEN_VOICE_SETTINGS = {
        stability: 0.50,
        similarity_boost: 0.75,
        style: 0.15,
        speed: 1.00,
        use_speaker_boost: true
    };

    const FALLBACK_ELEVEN_MODELS = [
        {
            model_id: 'eleven_v4',
            name: 'Eleven v4',
            description: 'Nhanh nhất & Giàu cảm xúc — hỗ trợ 90+ ngôn ngữ.'
        },
        {
            model_id: 'eleven_v3',
            name: 'Eleven v3',
            description: 'Biểu cảm cao, tự nhiên giàu ngữ điệu — hỗ trợ 70+ ngôn ngữ.'
        },
        {
            model_id: 'eleven_multilingual_v2',
            name: 'Eleven Multilingual v2',
            description: 'Ổn định nhất, bám sát chất giọng gốc — hỗ trợ 29 ngôn ngữ.'
        }
    ];

    // State
    let isProcessing = false;
    let elevenVoicesMap = new Map(); // voice_id -> { name, category, preview_url }
    let elevenModelsMap = new Map(); // model_id -> { model_id, name, description, priority }
    let currentPreviewAudio = null;
    let currentLineAudio = null;
    let currentPlayingLineBtn = null;
    let activeReviewSession = null; // { items, resolve, isStandalone }
    let activeMainTab = 'run';
    let latestVideoChapters = [];
    let latestTimelineOffsetSec = 0;
    let latestSequenceDurationSec = 0;
    let showReviewViRef = true;
    let currentSessionState = null; // Trạng thái phiên làm việc hiện tại để Autosave & Khôi phục
    let sessionSaveDebounceTimer = null;

    // ==========================================
    // SESSION STORE (AUTOSAVE & SMART AUDIO HASH CACHE)
    // ==========================================
    const SessionStore = (() => {
        const LAST_SESSION_KEY = 'actionsub_last_session_path';
        const MAX_SESSION_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 ngày

        function getRootDir() {
            if (!isNodeAvailable || !os || !path) return '';
            const rootDir = path.join(os.tmpdir(), 'actionsub_ai_sessions');
            try {
                if (!fs.existsSync(rootDir)) {
                    fs.mkdirSync(rootDir, { recursive: true });
                }
            } catch (e) {}
            return rootDir;
        }

        function sanitizeSessionKey(sequenceName) {
            const cleaned = String(sequenceName || 'untitled_sequence')
                .replace(/[^a-zA-Z0-9_]/g, '_')
                .replace(/_+/g, '_')
                .replace(/^_+|_+$/g, '')
                .slice(0, 80);
            return cleaned || 'untitled_sequence';
        }

        function getSessionDir(sessionKey) {
            const rootDir = getRootDir();
            if (!rootDir) return '';
            const safeKey = sanitizeSessionKey(sessionKey);
            const dir = path.join(rootDir, safeKey);
            try {
                if (!fs.existsSync(dir)) {
                    fs.mkdirSync(dir, { recursive: true });
                }
            } catch (e) {}
            return dir;
        }

        function getTtsCacheDir(sessionKey) {
            const dir = getSessionDir(sessionKey);
            if (!dir) return '';
            const cacheDir = path.join(dir, 'tts_cache');
            try {
                if (!fs.existsSync(cacheDir)) {
                    fs.mkdirSync(cacheDir, { recursive: true });
                }
            } catch (e) {}
            return cacheDir;
        }

        function cleanupOldSessions() {
            if (!isNodeAvailable || !fs || !path) return;
            const rootDir = getRootDir();
            if (!rootDir || !fs.existsSync(rootDir)) return;
            const now = Date.now();
            try {
                const entries = fs.readdirSync(rootDir);
                for (const name of entries) {
                    const entryPath = path.join(rootDir, name);
                    try {
                        const stat = fs.statSync(entryPath);
                        if (!stat.isDirectory()) continue;
                        let refTime = stat.mtimeMs;
                        const jsonPath = path.join(entryPath, 'session.json');
                        if (fs.existsSync(jsonPath)) {
                            const jStat = fs.statSync(jsonPath);
                            refTime = Math.max(refTime, jStat.mtimeMs);
                        }
                        if (now - refTime > MAX_SESSION_AGE_MS) {
                            fs.rmSync ? fs.rmSync(entryPath, { recursive: true, force: true }) : deleteDirRecursive(entryPath);
                        }
                    } catch (eOne) {}
                }
            } catch (e) {}
        }

        function deleteDirRecursive(dirPath) {
            if (!fs.existsSync(dirPath)) return;
            for (const f of fs.readdirSync(dirPath)) {
                const full = path.join(dirPath, f);
                if (fs.lstatSync(full).isDirectory()) {
                    deleteDirRecursive(full);
                } else {
                    try { fs.unlinkSync(full); } catch (e) {}
                }
            }
            try { fs.rmdirSync(dirPath); } catch (e) {}
        }

        function findLatestSessionFile() {
            if (!isNodeAvailable || !fs || !path) return '';
            try {
                const savedPath = localStorage.getItem(LAST_SESSION_KEY) || '';
                if (savedPath && fs.existsSync(savedPath)) {
                    return savedPath;
                }
            } catch (e) {}

            const rootDir = getRootDir();
            if (!rootDir || !fs.existsSync(rootDir)) return '';
            let newestPath = '';
            let newestMtime = 0;
            try {
                const entries = fs.readdirSync(rootDir);
                for (const name of entries) {
                    const candidate = path.join(rootDir, name, 'session.json');
                    if (fs.existsSync(candidate)) {
                        const st = fs.statSync(candidate);
                        if (st.mtimeMs > newestMtime) {
                            newestMtime = st.mtimeMs;
                            newestPath = candidate;
                        }
                    }
                }
            } catch (e) {}
            return newestPath;
        }

        function readSessionSummary(sessionFilePath) {
            if (!sessionFilePath || !fs || !fs.existsSync(sessionFilePath)) return null;
            try {
                const raw = fs.readFileSync(sessionFilePath, 'utf8');
                const parsed = JSON.parse(raw);
                if (!parsed || !Array.isArray(parsed.segments) || parsed.segments.length === 0) return null;
                return parsed;
            } catch (e) {
                return null;
            }
        }

        function saveCurrentSession() {
            if (!isNodeAvailable || !fs || !path || !currentSessionState) return '';
            try {
                // Đồng bộ ngược trạng thái mới nhất từ Tab 2 (activeReviewSession) nếu đang mở
                if (activeReviewSession && Array.isArray(activeReviewSession.items) && activeReviewSession.items.length > 0) {
                    currentSessionState.segments = activeReviewSession.items.map(it => ({
                        id: it.id,
                        startSec: Number(it.startSec) || 0,
                        endSec: Number(it.endSec) || 0,
                        timecode: it.timecode || '',
                        visualAction: it.visualAction || '',
                        text: String(it.text || '').replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim(),
                        viText: String(it.viText || '').replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim(),
                        checked: it.checked !== false,
                        audioHash: it.audioHash || '',
                        cachedMp3Path: it.cachedMp3Path || '',
                        actualStartSec: (typeof it.actualStartSec === 'number' && !isNaN(it.actualStartSec)) ? it.actualStartSec : null,
                        actualEndSec: (typeof it.actualEndSec === 'number' && !isNaN(it.actualEndSec)) ? it.actualEndSec : null,
                        actualDur: (typeof it.actualDur === 'number' && !isNaN(it.actualDur)) ? it.actualDur : null
                    }));
                }

                const sessionKey = currentSessionState.sessionKey || sanitizeSessionKey(currentSessionState.sequenceName || currentSessionState.baseName);
                currentSessionState.sessionKey = sessionKey;
                const sessionDir = getSessionDir(sessionKey);
                if (!sessionDir) return '';

                currentSessionState.savedAt = new Date().toISOString();
                const sessionFilePath = path.join(sessionDir, 'session.json');
                fs.writeFileSync(sessionFilePath, JSON.stringify(currentSessionState, null, 2), 'utf8');

                try {
                    localStorage.setItem(LAST_SESSION_KEY, sessionFilePath);
                } catch (eLS) {}

                refreshLoadSessionButtonUI();
                return sessionFilePath;
            } catch (e) {
                console.warn('SessionStore.saveCurrentSession error:', e);
                return '';
            }
        }

        function scheduleDebouncedSave() {
            if (sessionSaveDebounceTimer) {
                clearTimeout(sessionSaveDebounceTimer);
            }
            sessionSaveDebounceTimer = setTimeout(() => {
                sessionSaveDebounceTimer = null;
                saveCurrentSession();
            }, 500);
        }

        return {
            getRootDir,
            sanitizeSessionKey,
            getSessionDir,
            getTtsCacheDir,
            cleanupOldSessions,
            findLatestSessionFile,
            readSessionSummary,
            saveCurrentSession,
            scheduleDebouncedSave
        };
    })();

    function computeLineAudioHash(text, voiceId, modelId, voiceSettings) {
        const cleanText = String(text || '').replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim();
        const vs = voiceSettings || getElevenVoiceSettings();
        const payload = JSON.stringify({
            text: cleanText,
            voiceId: String(voiceId || ''),
            modelId: String(modelId || 'eleven_v4'),
            stability: Number(vs.stability !== undefined ? vs.stability : DEFAULT_ELEVEN_VOICE_SETTINGS.stability).toFixed(2),
            similarity_boost: Number(vs.similarity_boost !== undefined ? vs.similarity_boost : DEFAULT_ELEVEN_VOICE_SETTINGS.similarity_boost).toFixed(2),
            style: Number(vs.style !== undefined ? vs.style : DEFAULT_ELEVEN_VOICE_SETTINGS.style).toFixed(2),
            speed: Number(vs.speed !== undefined ? vs.speed : DEFAULT_ELEVEN_VOICE_SETTINGS.speed).toFixed(2),
            use_speaker_boost: Boolean(vs.use_speaker_boost)
        });
        if (crypto) {
            return crypto.createHash('md5').update(payload, 'utf8').digest('hex');
        }
        let h = 0;
        for (let i = 0; i < payload.length; i++) {
            h = ((h << 5) - h + payload.charCodeAt(i)) | 0;
        }
        return String(h >>> 0);
    }

    function getCurrentVoiceConfigForHash() {
        return {
            voiceId: elevenVoiceIdSelect ? elevenVoiceIdSelect.value : '',
            modelId: (elevenModelIdSelect && elevenModelIdSelect.value) ? elevenModelIdSelect.value : 'eleven_v4',
            voiceSettings: getElevenVoiceSettings()
        };
    }

    function getLineCacheState(item) {
        const hasFile = Boolean(item && item.cachedMp3Path && fs && fs.existsSync(item.cachedMp3Path) && fs.statSync(item.cachedMp3Path).size >= 256);
        if (!hasFile) {
            return { hasFile: false, isMatch: false, status: 'none', currentHash: '' };
        }
        const cfg = getCurrentVoiceConfigForHash();
        const currentHash = computeLineAudioHash(item.text, cfg.voiceId, cfg.modelId, cfg.voiceSettings);
        const isMatch = Boolean(item.audioHash && item.audioHash === currentHash);
        return {
            hasFile: true,
            isMatch: isMatch,
            status: isMatch ? 'cached' : 'stale',
            currentHash: currentHash
        };
    }

    function formatSavedAtLabel(isoStr) {
        if (!isoStr) return '';
        try {
            const d = new Date(isoStr);
            if (isNaN(d.getTime())) return '';
            const hh = String(d.getHours()).padStart(2, '0');
            const mm = String(d.getMinutes()).padStart(2, '0');
            const dd = String(d.getDate()).padStart(2, '0');
            const mo = String(d.getMonth() + 1).padStart(2, '0');
            return `${hh}:${mm} ${dd}/${mo}`;
        } catch (e) {
            return '';
        }
    }

    function refreshLoadSessionButtonUI() {
        if (!btnLoadLastSession) return;
        const latestFile = SessionStore.findLatestSessionFile();
        const summary = latestFile ? SessionStore.readSessionSummary(latestFile) : null;
        if (!summary) {
            btnLoadLastSession.disabled = true;
            btnLoadLastSession.title = 'Chưa có phiên nào được lưu';
            return;
        }
        btnLoadLastSession.disabled = false;
        const seqName = summary.sequenceName || summary.baseName || 'Sequence';
        const savedLabel = formatSavedAtLabel(summary.savedAt);
        const cachedCount = (summary.segments || []).filter(s => s && s.cachedMp3Path && fs && fs.existsSync(s.cachedMp3Path)).length;
        btnLoadLastSession.title = `Khôi phục phiên "${seqName}"${savedLabel ? ` (Lưu lúc ${savedLabel})` : ''} — ${summary.segments.length} câu, ${cachedCount} Voice cache`;
    }

    function updatePostAudioSettingsUI() {
        if (duckAmountDb && duckAmountDbVal) {
            duckAmountDbVal.textContent = `${Number(duckAmountDb.value)} dB`;
        }
        if (duckControlsGrid && enableAutoDucking) {
            duckControlsGrid.classList.toggle('duck-disabled', !enableAutoDucking.checked);
        }
    }

    function getPostAudioSettings() {
        const masterOn = enableVoiceMastering ? Boolean(enableVoiceMastering.checked) : true;
        const duckOn = enableAutoDucking ? Boolean(enableAutoDucking.checked) : true;
        let dDb = duckAmountDb ? Number(duckAmountDb.value) : -14;
        if (isNaN(dDb)) dDb = -14;
        dDb = Math.max(-24, Math.min(-4, dDb));
        let fSec = duckFadeSec ? Number(duckFadeSec.value) : 0.30;
        if (isNaN(fSec) || fSec < 0.05) fSec = 0.30;
        fSec = Math.min(2.0, fSec);
        return {
            enableMastering: masterOn,
            enableDucking: duckOn,
            duckDb: dDb,
            fadeSec: fSec
        };
    }

    // ==========================================
    // INITIALIZATION & SETTINGS STORAGE
    // ==========================================
    function initSettings() {
        try {
            const savedKey = localStorage.getItem('actionsub_gemini_api_key') || '';
            if (savedKey) apiKeyInput.value = savedKey;

            let savedModel = localStorage.getItem('actionsub_gemini_model') || 'gemini-3.8-flash';
            if (!savedModel || !savedModel.includes('3.8') || savedModel.toLowerCase().includes('preview')) {
                savedModel = 'gemini-3.8-flash';
                localStorage.setItem('actionsub_gemini_model', 'gemini-3.8-flash');
            }

            if (modelNameInput) modelNameInput.value = savedModel;
            if (headerBadge) headerBadge.textContent = savedModel;

            const savedLang = localStorage.getItem('actionsub_gemini_lang') || 'English';
            const langExists = Array.from(targetLanguageSelect.options).some(o => o.value === savedLang);
            if (langExists) {
                targetLanguageSelect.value = savedLang;
                customLanguageInput.style.display = 'none';
            } else {
                targetLanguageSelect.value = 'custom';
                customLanguageInput.value = savedLang;
                customLanguageInput.style.display = 'block';
            }

            const savedPersona = localStorage.getItem('actionsub_persona_mode') || 'us_senior_diy';
            if (personaModeSelect) {
                personaModeSelect.value = (savedPersona === 'standard') ? 'standard' : 'us_senior_diy';
            }
            updatePersonaUI(personaModeSelect ? personaModeSelect.value : 'us_senior_diy');

            const savedStoryContext = localStorage.getItem('actionsub_story_context');
            if (savedStoryContext !== null && storyContextInput) {
                storyContextInput.value = savedStoryContext;
            }

            const savedPrompt = localStorage.getItem('actionsub_gemini_prompt');
            const isLegacyPrompt = savedPrompt && (
                savedPrompt.includes('Smart Milestone Density') ||
                savedPrompt.includes('High-Retention') ||
                savedPrompt.includes('ANTI-REPETITION')
            );
            if (savedPrompt !== null && savedPrompt.trim().length > 0 && !isLegacyPrompt) {
                systemPromptInput.value = savedPrompt;
            } else {
                systemPromptInput.value = (savedPersona === 'us_senior_diy') ? US_SENIOR_DIY_SYSTEM_PROMPT : DEFAULT_SYSTEM_PROMPT;
                localStorage.setItem('actionsub_gemini_prompt', systemPromptInput.value);
            }

            const savedFfmpeg = localStorage.getItem('actionsub_gemini_ffmpeg');
            if (savedFfmpeg !== null) {
                enableFfmpegCheckbox.checked = savedFfmpeg === 'true';
            }

            const savedAutoInsert = localStorage.getItem('actionsub_auto_insert');
            if (savedAutoInsert !== null && autoInsertTimeline) {
                autoInsertTimeline.checked = savedAutoInsert === 'true';
            }

            const savedInsertMode = localStorage.getItem('actionsub_insert_mode');
            if (savedInsertMode && insertMode) insertMode.value = savedInsertMode;

            const savedFont = localStorage.getItem('actionsub_sub_font');
            if (savedFont && subFont) subFont.value = savedFont;

            const savedSize = localStorage.getItem('actionsub_sub_size');
            if (savedSize && subSize) subSize.value = savedSize;

            const savedColor = localStorage.getItem('actionsub_sub_color');
            if (savedColor && subColor) {
                subColor.value = savedColor;
                if (subColorHex) subColorHex.textContent = savedColor.toUpperCase();
            }

            const savedStrokeColor = localStorage.getItem('actionsub_sub_stroke_color');
            if (savedStrokeColor && subStrokeColor) {
                subStrokeColor.value = savedStrokeColor;
                if (subStrokeColorHex) subStrokeColorHex.textContent = savedStrokeColor.toUpperCase();
            }

            const savedStrokeWidth = localStorage.getItem('actionsub_sub_stroke_width');
            if (savedStrokeWidth && subStrokeWidth) subStrokeWidth.value = savedStrokeWidth;

            const savedPosY = localStorage.getItem('actionsub_sub_pos_y');
            if (savedPosY && subPosY) subPosY.value = savedPosY;

            const savedMaxChars = localStorage.getItem('actionsub_max_chars');
            if (savedMaxChars && maxCharsPerLine) maxCharsPerLine.value = savedMaxChars;

            // ElevenLabs TTS Settings
            const savedElevenEnabled = localStorage.getItem('actionsub_eleven_enabled');
            if (enableElevenTts) {
                enableElevenTts.checked = savedElevenEnabled !== null ? (savedElevenEnabled === 'true') : true;
            }
            const savedElevenKey = localStorage.getItem('actionsub_eleven_api_key') || '';
            if (elevenApiKeyInput && savedElevenKey) elevenApiKeyInput.value = savedElevenKey;

            const savedStab = localStorage.getItem('actionsub_eleven_stability');
            if (elevenStability) elevenStability.value = savedStab !== null ? savedStab : String(DEFAULT_ELEVEN_VOICE_SETTINGS.stability);

            const savedSim = localStorage.getItem('actionsub_eleven_similarity');
            if (elevenSimilarity) elevenSimilarity.value = savedSim !== null ? savedSim : String(DEFAULT_ELEVEN_VOICE_SETTINGS.similarity_boost);

            const savedStyle = localStorage.getItem('actionsub_eleven_style');
            if (elevenStyle) elevenStyle.value = savedStyle !== null ? savedStyle : String(DEFAULT_ELEVEN_VOICE_SETTINGS.style);

            const savedSpeed = localStorage.getItem('actionsub_eleven_speed');
            if (elevenSpeed) elevenSpeed.value = savedSpeed !== null ? savedSpeed : String(DEFAULT_ELEVEN_VOICE_SETTINGS.speed);

            const savedBoost = localStorage.getItem('actionsub_eleven_speaker_boost');
            if (elevenSpeakerBoost) {
                elevenSpeakerBoost.checked = savedBoost !== null ? (savedBoost === 'true') : DEFAULT_ELEVEN_VOICE_SETTINGS.use_speaker_boost;
            }

            // Khôi phục danh sách giọng & model đã cache từ phiên trước (nếu có)
            const cachedVoicesRaw = localStorage.getItem('actionsub_eleven_voices_cache');
            if (cachedVoicesRaw) {
                try {
                    const cachedVoices = JSON.parse(cachedVoicesRaw);
                    if (Array.isArray(cachedVoices) && cachedVoices.length > 0) {
                        populateElevenVoicesDropdown(cachedVoices, localStorage.getItem('actionsub_eleven_voice_id') || '');
                    }
                } catch (e) {}
            }

            const cachedModelsRaw = localStorage.getItem('actionsub_eleven_models_cache');
            let savedElevenModel = localStorage.getItem('actionsub_eleven_model_id') || 'eleven_v4';
            const migratedV4 = localStorage.getItem('actionsub_eleven_model_v4_migrated') === 'true';
            if (!migratedV4) {
                if (/2_5|2\.5/i.test(savedElevenModel)) {
                    savedElevenModel = 'eleven_v4';
                    localStorage.setItem('actionsub_eleven_model_id', 'eleven_v4');
                }
                localStorage.setItem('actionsub_eleven_model_v4_migrated', 'true');
            }

            let initialModelsLoaded = false;
            if (cachedModelsRaw) {
                try {
                    const cachedModels = JSON.parse(cachedModelsRaw);
                    if (Array.isArray(cachedModels) && cachedModels.length > 0) {
                        populateElevenModelsDropdown(cachedModels, savedElevenModel);
                        initialModelsLoaded = true;
                    }
                } catch (e) {}
            }
            if (!initialModelsLoaded) {
                populateElevenModelsDropdown(FALLBACK_ELEVEN_MODELS, savedElevenModel);
            }

            updateElevenSliderReadouts();
            updateElevenEnabledUI();
            updateElevenModelDescUI();
            updateStyleControlsVisibility();

            // Khôi phục cấu hình Mastering & Auto-Ducking
            const savedMastering = localStorage.getItem('actionsub_voice_mastering');
            if (enableVoiceMastering) {
                enableVoiceMastering.checked = savedMastering !== null ? (savedMastering === 'true') : true;
            }
            const savedDucking = localStorage.getItem('actionsub_auto_ducking');
            if (enableAutoDucking) {
                enableAutoDucking.checked = savedDucking !== null ? (savedDucking === 'true') : true;
            }
            const savedDuckDb = localStorage.getItem('actionsub_duck_db');
            if (duckAmountDb && savedDuckDb !== null) {
                duckAmountDb.value = savedDuckDb;
            }
            const savedDuckFade = localStorage.getItem('actionsub_duck_fade');
            if (duckFadeSec && savedDuckFade !== null) {
                duckFadeSec.value = savedDuckFade;
            }
            updatePostAudioSettingsUI();
            syncQuickOverviewBar();

            // Dọn phiên cũ hơn 7 ngày & cập nhật nút Khôi phục phiên gần nhất
            SessionStore.cleanupOldSessions();
            refreshLoadSessionButtonUI();

            const savedShowVi = localStorage.getItem('actionsub_show_review_vi');
            showReviewViRef = savedShowVi !== null ? (savedShowVi === 'true') : true;
            updateReviewViVisibilityUI();

            // Tự động đồng bộ danh sách model TTS thực tế từ /v1/models ngay khi khởi động nếu đã có API Key
            if (savedElevenKey && isNodeAvailable) {
                setTimeout(() => {
                    syncElevenModelsFromApi(savedElevenKey, true).catch(() => {});
                }, 400);
            }

            if (isNodeAvailable) {
                engineStatus.textContent = `Node ${process.version}`;
                engineStatus.style.color = '#8ec07c';
            } else {
                engineStatus.textContent = "Node.js N/A";
                engineStatus.style.color = '#e06c75';
                addLog("Cảnh báo: CEP chưa bật Node.js. Vui lòng kiểm tra manifest.xml!", "error");
            }
        } catch (e) {
            console.error("Init settings error:", e);
        }
    }

    function saveSettings() {
        try {
            localStorage.setItem('actionsub_gemini_api_key', apiKeyInput.value.trim());
            if (modelNameInput) {
                const currentModel = modelNameInput.value.trim() || 'gemini-3.8-flash';
                localStorage.setItem('actionsub_gemini_model', currentModel);
                if (headerBadge) headerBadge.textContent = currentModel;
            }
            const lang = targetLanguageSelect.value === 'custom' ? customLanguageInput.value.trim() : targetLanguageSelect.value;
            localStorage.setItem('actionsub_gemini_lang', lang);
            if (personaModeSelect) localStorage.setItem('actionsub_persona_mode', personaModeSelect.value);
            if (storyContextInput) localStorage.setItem('actionsub_story_context', storyContextInput.value.trim());
            localStorage.setItem('actionsub_gemini_prompt', systemPromptInput.value);
            localStorage.setItem('actionsub_gemini_ffmpeg', String(enableFfmpegCheckbox.checked));

            if (autoInsertTimeline) localStorage.setItem('actionsub_auto_insert', String(autoInsertTimeline.checked));
            if (insertMode) localStorage.setItem('actionsub_insert_mode', insertMode.value);
            if (subFont) localStorage.setItem('actionsub_sub_font', subFont.value.trim());
            if (subSize) localStorage.setItem('actionsub_sub_size', subSize.value);
            if (subColor) localStorage.setItem('actionsub_sub_color', subColor.value);
            if (subStrokeColor) localStorage.setItem('actionsub_sub_stroke_color', subStrokeColor.value);
            if (subStrokeWidth) localStorage.setItem('actionsub_sub_stroke_width', subStrokeWidth.value);
            if (subPosY) localStorage.setItem('actionsub_sub_pos_y', subPosY.value);
            if (maxCharsPerLine) localStorage.setItem('actionsub_max_chars', maxCharsPerLine.value);

            // Save ElevenLabs TTS settings
            if (enableElevenTts) localStorage.setItem('actionsub_eleven_enabled', String(enableElevenTts.checked));
            if (elevenApiKeyInput) localStorage.setItem('actionsub_eleven_api_key', elevenApiKeyInput.value.trim());
            if (elevenVoiceIdSelect && elevenVoiceIdSelect.value) localStorage.setItem('actionsub_eleven_voice_id', elevenVoiceIdSelect.value);
            if (elevenModelIdSelect && elevenModelIdSelect.value) localStorage.setItem('actionsub_eleven_model_id', elevenModelIdSelect.value);
            if (elevenStability) localStorage.setItem('actionsub_eleven_stability', elevenStability.value);
            if (elevenSimilarity) localStorage.setItem('actionsub_eleven_similarity', elevenSimilarity.value);
            if (elevenStyle) localStorage.setItem('actionsub_eleven_style', elevenStyle.value);
            if (elevenSpeed) localStorage.setItem('actionsub_eleven_speed', elevenSpeed.value);
            if (elevenSpeakerBoost) localStorage.setItem('actionsub_eleven_speaker_boost', String(elevenSpeakerBoost.checked));

            // Save Mastering & Auto-Ducking settings
            if (enableVoiceMastering) localStorage.setItem('actionsub_voice_mastering', String(enableVoiceMastering.checked));
            if (enableAutoDucking) localStorage.setItem('actionsub_auto_ducking', String(enableAutoDucking.checked));
            if (duckAmountDb) localStorage.setItem('actionsub_duck_db', duckAmountDb.value);
            if (duckFadeSec) localStorage.setItem('actionsub_duck_fade', duckFadeSec.value);

            syncQuickOverviewBar();
            if (activeReviewSession) {
                refreshAllReviewCardCacheBadges();
                updateReviewStats();
            }
        } catch (e) {
            console.error("Save settings error:", e);
        }
    }

    // ==========================================
    // 4-TAB NAVIGATION & QUICK OVERVIEW SYNC
    // ==========================================
    function switchMainTab(tabName) {
        const target = tabName || 'run';
        activeMainTab = target;

        const allButtons = document.querySelectorAll('.main-tab-btn');
        allButtons.forEach(btn => {
            const isActive = btn.getAttribute('data-tab') === target;
            btn.classList.toggle('active', isActive);
            btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
        });

        const allPanels = document.querySelectorAll('.tab-panel');
        allPanels.forEach(panel => {
            const isActive = panel.getAttribute('data-tab-panel') === target;
            panel.classList.toggle('active', isActive);
        });

        syncQuickOverviewBar();

        if (target === 'review') {
            requestAnimationFrame(() => resizeAllReviewTextareas());
        }
    }

    function switchReviewSubTab(subtabName) {
        const isChapters = subtabName === 'chapters';
        if (subTabScriptBtn) subTabScriptBtn.classList.toggle('active', !isChapters);
        if (subTabChaptersBtn) subTabChaptersBtn.classList.toggle('active', isChapters);
        if (reviewScriptSubview) reviewScriptSubview.style.display = isChapters ? 'none' : 'flex';
        if (reviewChaptersSubview) reviewChaptersSubview.style.display = isChapters ? 'flex' : 'none';
        if (!isChapters) {
            requestAnimationFrame(() => resizeAllReviewTextareas());
        }
    }

    function setReviewTabBadge(state, text) {
        if (!tabReviewBadge) return;
        if (!state || state === 'hidden') {
            tabReviewBadge.style.display = 'none';
            return;
        }
        tabReviewBadge.className = `tab-badge ${state}`;
        tabReviewBadge.textContent = text || '• Chờ duyệt';
        tabReviewBadge.style.display = 'inline-flex';
    }

    function getShortVoiceDisplayName() {
        if (!elevenVoiceIdSelect || !elevenVoiceIdSelect.value) return '';
        const meta = elevenVoicesMap.get(elevenVoiceIdSelect.value);
        if (meta && meta.name) return meta.name;
        const opt = elevenVoiceIdSelect.selectedOptions && elevenVoiceIdSelect.selectedOptions[0];
        if (!opt) return '';
        return opt.textContent.replace(/\s*\([^)]*\)\s*$/g, '').trim();
    }

    function getShortElevenModelName() {
        const modelId = (elevenModelIdSelect && elevenModelIdSelect.value) ? elevenModelIdSelect.value : 'eleven_v4';
        const meta = elevenModelsMap.get(modelId);
        const lowerId = modelId.toLowerCase();
        const lowerName = (meta && meta.name) ? meta.name.toLowerCase() : '';
        if (lowerId === 'eleven_v4' || /\bv4\b/i.test(lowerName) || /_v4(?:$|_)/i.test(lowerId)) return 'Eleven v4';
        if (lowerId === 'eleven_v3' || /\bv3\b/i.test(lowerName) || /_v3(?:$|_)/i.test(lowerId)) return 'Eleven v3';
        if (lowerId === 'eleven_multilingual_v2' || lowerName.includes('multilingual v2')) return 'Multilingual v2';
        if (meta && meta.name) return meta.name.replace(/^Eleven\s+/i, '').trim();
        return modelId;
    }

    function syncQuickOverviewBar() {
        const currentModel = (modelNameInput && modelNameInput.value.trim()) ? modelNameInput.value.trim() : 'gemini-3.8-flash';
        if (headerBadge) headerBadge.textContent = currentModel;
        if (quickGeminiModel) quickGeminiModel.textContent = currentModel;

        const isCreative = !personaModeSelect || personaModeSelect.value === 'us_senior_diy';
        if (quickPersonaName) {
            quickPersonaName.textContent = isCreative ? 'Creative Inventions' : 'Standard Action';
        }

        const ttsOn = enableElevenTts ? enableElevenTts.checked : true;
        const voiceName = getShortVoiceDisplayName();
        const elevenModelShort = getShortElevenModelName();

        if (quickElevenModel) {
            quickElevenModel.textContent = elevenModelShort;
        }
        if (quickElevenToggle) {
            quickElevenToggle.checked = ttsOn;
        }
        if (elevenToggleStatusText) {
            elevenToggleStatusText.textContent = ttsOn ? 'Đang bật' : 'Đang tắt';
            elevenToggleStatusText.style.color = ttsOn ? '#c4b5fd' : '#8f9cad';
        }
        if (quickElevenVoice) {
            if (!ttsOn) {
                quickElevenVoice.textContent = 'Đang tắt Voice';
            } else {
                quickElevenVoice.textContent = voiceName || 'Chưa chọn giọng';
            }
        }
        if (headerElevenBadge) {
            headerElevenBadge.classList.toggle('off', !ttsOn);
            headerElevenBadge.title = `ElevenLabs TTS (${elevenModelShort}) — Nhấn để mở tab Giọng đọc`;
            if (!ttsOn) {
                headerElevenBadge.textContent = '🎙️ Voice: Tắt';
            } else {
                headerElevenBadge.textContent = voiceName
                    ? `🎙️ ${voiceName} • ${elevenModelShort}`
                    : `🎙️ ${elevenModelShort}`;
            }
        }
    }

    function renderChaptersTab(chapters, timelineOffsetSec = 0) {
        latestVideoChapters = Array.isArray(chapters) ? chapters : [];
        latestTimelineOffsetSec = Number(timelineOffsetSec) || 0;

        if (chaptersSubPillCount) {
            chaptersSubPillCount.textContent = String(latestVideoChapters.length);
        }
        if (btnCopyChapters) {
            btnCopyChapters.disabled = latestVideoChapters.length === 0;
        }
        if (btnReinsertChapterMarkers) {
            btnReinsertChapterMarkers.disabled = latestVideoChapters.length === 0;
        }
        if (!chaptersListContainer) return;

        if (latestVideoChapters.length === 0) {
            chaptersListContainer.innerHTML = '<div class="chapters-empty-note">Chưa có danh sách Chapters nào. Hãy chạy quy trình ở tab 🚀 Chạy &amp; Tiến trình.</div>';
            return;
        }

        chaptersListContainer.innerHTML = '';
        const frag = document.createDocumentFragment();
        latestVideoChapters.forEach((ch) => {
            const row = document.createElement('div');
            row.className = 'chapter-row';

            const timePill = document.createElement('span');
            timePill.className = 'chapter-time-pill';
            timePill.textContent = formatSecondsToMMSS(ch.startSec);

            const titleSpan = document.createElement('span');
            titleSpan.className = 'chapter-title-text';
            titleSpan.textContent = ch.title;

            row.appendChild(timePill);
            row.appendChild(titleSpan);
            frag.appendChild(row);
        });
        chaptersListContainer.appendChild(frag);
    }

    function updateElevenSliderReadouts() {
        if (elevenStability && elevenStabilityVal) {
            elevenStabilityVal.textContent = Number(elevenStability.value).toFixed(2);
        }
        if (elevenSimilarity && elevenSimilarityVal) {
            elevenSimilarityVal.textContent = Number(elevenSimilarity.value).toFixed(2);
        }
        if (elevenStyle && elevenStyleVal) {
            elevenStyleVal.textContent = Number(elevenStyle.value).toFixed(2);
        }
        if (elevenSpeed && elevenSpeedVal) {
            elevenSpeedVal.textContent = `${Number(elevenSpeed.value).toFixed(2)}x`;
        }
    }

    function updateElevenEnabledUI() {
        if (elevenSectionBody && enableElevenTts) {
            elevenSectionBody.classList.toggle('tts-disabled', !enableElevenTts.checked);
        }
        syncQuickOverviewBar();
    }

    function getElevenVoiceSettings() {
        return {
            stability: elevenStability ? Number(elevenStability.value) : DEFAULT_ELEVEN_VOICE_SETTINGS.stability,
            similarity_boost: elevenSimilarity ? Number(elevenSimilarity.value) : DEFAULT_ELEVEN_VOICE_SETTINGS.similarity_boost,
            style: elevenStyle ? Number(elevenStyle.value) : DEFAULT_ELEVEN_VOICE_SETTINGS.style,
            speed: elevenSpeed ? Number(elevenSpeed.value) : DEFAULT_ELEVEN_VOICE_SETTINGS.speed,
            use_speaker_boost: elevenSpeakerBoost ? Boolean(elevenSpeakerBoost.checked) : DEFAULT_ELEVEN_VOICE_SETTINGS.use_speaker_boost
        };
    }

    function updatePersonaUI(mode) {
        if (!personaBadge) return;
        if (mode === 'us_senior_diy') {
            personaBadge.textContent = 'Creative Inventions';
            personaBadge.classList.add('us-diy');
            if (personaGroup) personaGroup.classList.add('active-us-diy');
        } else {
            personaBadge.textContent = 'Standard';
            personaBadge.classList.remove('us-diy');
            if (personaGroup) personaGroup.classList.remove('active-us-diy');
        }
    }

    function updateStyleControlsVisibility() {
        const isAuto = autoInsertTimeline ? autoInsertTimeline.checked : true;
        if (insertModeContainer) insertModeContainer.style.opacity = isAuto ? '1' : '0.4';
    }

    // ==========================================
    // LOGGING & UI HELPERS
    // ==========================================
    function getLogTagLabel(type) {
        switch (type) {
            case 'step': return 'BƯỚC';
            case 'success': return 'HOÀN TẤT';
            case 'warning': return 'LƯU Ý';
            case 'error': return 'LỖI';
            case 'dim': return 'TIẾN TRÌNH';
            default: return 'THÔNG TIN';
        }
    }

    function updateLogCountBadge() {
        if (!logCountBadge || !statusLog) return;
        const count = statusLog.querySelectorAll('.log-line').length;
        logCountBadge.textContent = `${count} dòng`;
    }

    function addLog(message, type = 'info') {
        const now = new Date();
        const hh = String(now.getHours()).padStart(2, '0');
        const mm = String(now.getMinutes()).padStart(2, '0');
        const ss = String(now.getSeconds()).padStart(2, '0');
        const timeStr = `${hh}:${mm}:${ss}`;

        const line = document.createElement('div');
        line.className = `log-line ${type}`;

        const timeSpan = document.createElement('span');
        timeSpan.className = 'log-time';
        timeSpan.textContent = timeStr;

        const tagSpan = document.createElement('span');
        tagSpan.className = 'log-tag';
        tagSpan.textContent = getLogTagLabel(type);

        const msgSpan = document.createElement('span');
        msgSpan.className = 'log-msg';
        msgSpan.textContent = message;

        line.appendChild(timeSpan);
        line.appendChild(tagSpan);
        line.appendChild(msgSpan);

        statusLog.appendChild(line);
        statusLog.scrollTop = statusLog.scrollHeight;
        updateLogCountBadge();

        if (logStatusDot) {
            if (type === 'error') {
                logStatusDot.className = 'log-status-dot error';
            } else if (isProcessing) {
                logStatusDot.className = 'log-status-dot running';
            } else {
                logStatusDot.className = 'log-status-dot';
            }
        }
    }

    function clearLog() {
        statusLog.innerHTML = '';
        updateLogCountBadge();
        if (logStatusDot && !isProcessing) {
            logStatusDot.className = 'log-status-dot';
        }
    }

    function setProgress(percent, isIndeterminate = false) {
        const clamped = Math.min(100, Math.max(0, Math.round(percent || 0)));
        progressBarContainer.style.display = 'block';
        if (logProgressBadge) {
            logProgressBadge.style.display = 'inline-block';
            logProgressBadge.textContent = isIndeterminate ? 'Đang xử lý...' : `${clamped}%`;
        }
        if (trackerProgressFill && !isIndeterminate) {
            trackerProgressFill.style.width = `${clamped}%`;
        }
        if (isIndeterminate) {
            progressBarInner.classList.add('indeterminate');
        } else {
            progressBarInner.classList.remove('indeterminate');
            progressBarInner.style.width = `${clamped}%`;
        }
    }

    function hideProgress() {
        progressBarContainer.style.display = 'none';
        progressBarInner.classList.remove('indeterminate');
        progressBarInner.style.width = '0%';
    }

    // ==========================================
    // LIVE PROGRESS TRACKER (BẢNG THEO DÕI TIẾN ĐỘ TRỰC QUAN — 7 CHẶNG)
    // ==========================================
    const ProgressTracker = (() => {
        const DEFAULT_STAGE_LABELS = {
            proxy: 'Xuất Proxy',
            segment: 'Cắt đoạn',
            step1: 'Bước 1: Quét AI',
            step2: 'Bước 2: Biên tập',
            step3: 'Bước 3: Tạo Chapters',
            voice: 'Duyệt & Sinh Voice',
            timeline: 'Chèn Timeline'
        };

        let timerInterval = null;
        let startTimeMs = 0;
        let currentStageKey = null;
        let nonChunkStagesDone = new Set(); // proxy, segment, step2, step3, voice, timeline
        let totalChunks = 0;
        let chunksState = []; // [{ range, status, detail, model, statusText }]
        let isFinished = false;

        function stopTimer() {
            if (timerInterval) {
                clearInterval(timerInterval);
                timerInterval = null;
            }
        }

        function startTimer() {
            stopTimer();
            startTimeMs = Date.now();
            if (trackerTimer) trackerTimer.textContent = '⏱ 00:00';
            timerInterval = setInterval(() => {
                if (!trackerTimer) return;
                const elapsedSec = Math.floor((Date.now() - startTimeMs) / 1000);
                trackerTimer.textContent = `⏱ ${formatSecondsToMMSS(elapsedSec)}`;
            }, 1000);
        }

        function setDotState(state) {
            if (!trackerDot) return;
            trackerDot.className = `tracker-dot ${state}`;
        }

        function getStageEl(stageKey) {
            if (!trackerStages) return null;
            return trackerStages.querySelector(`.stage-pill[data-stage="${stageKey}"]`);
        }

        function setStageVisual(stageKey, status, labelText) {
            const el = getStageEl(stageKey);
            if (!el) return;
            el.className = `stage-pill ${status}`;
            const iconEl = el.querySelector('.stage-icon');
            const labelEl = el.querySelector('.stage-label');
            if (iconEl) {
                if (status === 'running') iconEl.textContent = '🔄';
                else if (status === 'waiting') iconEl.textContent = '⏸️';
                else if (status === 'done') iconEl.textContent = '✅';
                else if (status === 'error') iconEl.textContent = '❌';
                else iconEl.textContent = '○';
            }
            if (labelEl) {
                labelEl.textContent = labelText || DEFAULT_STAGE_LABELS[stageKey] || stageKey;
            }
        }

        function recalculateCountersAndPercent() {
            const chunkUnitsTotal = totalChunks > 0 ? totalChunks : 1;
            const totalUnits = chunkUnitsTotal + 6; // 1 Proxy + 1 Segment + N Chunks + 1 Step2 + 1 Step3 + 1 Voice + 1 Timeline
            const doneChunks = chunksState.filter(c => c.status === 'done').length;
            const doneUnits = Math.min(totalUnits, nonChunkStagesDone.size + doneChunks);
            const remainUnits = Math.max(0, totalUnits - doneUnits);
            const pct = totalUnits > 0 ? Math.round((doneUnits / totalUnits) * 100) : 0;

            if (trackerDoneCount) trackerDoneCount.textContent = `${doneUnits} / ${totalUnits}`;
            if (trackerRemainCount) trackerRemainCount.textContent = `${remainUnits}`;

            if (!isFinished) {
                if (trackerProgressFill) {
                    trackerProgressFill.classList.remove('error');
                    trackerProgressFill.style.width = `${pct}%`;
                }
                if (logProgressBadge) {
                    logProgressBadge.style.display = 'inline-block';
                    logProgressBadge.textContent = `${pct}%`;
                }
                if (progressBarContainer && progressBarInner) {
                    progressBarContainer.style.display = 'block';
                    progressBarInner.classList.remove('indeterminate');
                    progressBarInner.style.width = `${pct}%`;
                }
            }

            return { doneUnits, totalUnits, remainUnits, doneChunks, pct };
        }

        function renderChunkPill(index) {
            if (!trackerChunksGrid) return;
            const pill = trackerChunksGrid.querySelector(`.chunk-pill[data-chunk="${index}"]`);
            const c = chunksState[index];
            if (!pill || !c) return;

            pill.className = `chunk-pill ${c.status}`;
            const num = index + 1;
            if (c.status === 'running') {
                pill.textContent = `#${num} 🔄`;
            } else if (c.status === 'retrying') {
                pill.textContent = `#${num} ⚠️ ${c.detail || 'Thử lại'}`;
            } else if (c.status === 'done') {
                pill.textContent = `#${num} ✅ ${c.detail || ''}`.trim();
            } else if (c.status === 'error') {
                pill.textContent = `#${num} ❌`;
            } else {
                pill.textContent = `#${num} ○`;
            }

            const tooltipParts = [`Phân đoạn #${num}`];
            if (c.range) tooltipParts.push(`Khung giờ: ${c.range}`);
            if (c.model) tooltipParts.push(`Model: ${c.model}`);
            if (c.statusText) tooltipParts.push(`Trạng thái: ${c.statusText}`);
            pill.title = tooltipParts.join(' | ');
        }

        return {
            reset() {
                isFinished = false;
                currentStageKey = null;
                nonChunkStagesDone = new Set();
                totalChunks = 0;
                chunksState = [];

                Object.keys(DEFAULT_STAGE_LABELS).forEach(key => {
                    setStageVisual(key, 'pending', DEFAULT_STAGE_LABELS[key]);
                });

                if (trackerChunksGrid) trackerChunksGrid.innerHTML = '';
                if (trackerChunksWrap) trackerChunksWrap.style.display = 'none';
                if (trackerProgressFill) {
                    trackerProgressFill.classList.remove('error');
                    trackerProgressFill.style.width = '0%';
                }
                if (trackerActiveTask) trackerActiveTask.textContent = 'Đang khởi tạo phiên xử lý...';
                setDotState('running');
                startTimer();
                recalculateCountersAndPercent();
            },

            startStage(stageKey, activeLabel, customPillLabel) {
                currentStageKey = stageKey;
                setDotState('running');
                if (trackerActiveTask && activeLabel) {
                    trackerActiveTask.textContent = activeLabel;
                }
                setStageVisual(stageKey, 'running', customPillLabel || DEFAULT_STAGE_LABELS[stageKey]);
                recalculateCountersAndPercent();
            },

            pauseStage(stageKey, pillLabel, activeLabel) {
                currentStageKey = stageKey;
                setDotState('waiting');
                if (trackerActiveTask && activeLabel) {
                    trackerActiveTask.textContent = activeLabel;
                }
                setStageVisual(stageKey, 'waiting', pillLabel || 'Chờ duyệt');
                recalculateCountersAndPercent();
            },

            updateVoiceProgress(doneCount, totalCount) {
                currentStageKey = 'voice';
                setDotState('running');
                setStageVisual('voice', 'running', `Sinh Voice ${doneCount}/${totalCount} câu`);
                if (trackerActiveTask) {
                    trackerActiveTask.textContent = `Đang sinh voice: ${doneCount}/${totalCount} câu...`;
                }
            },

            completeStage(stageKey, summaryText) {
                if (stageKey !== 'step1') {
                    nonChunkStagesDone.add(stageKey);
                }
                setStageVisual(stageKey, 'done', summaryText || DEFAULT_STAGE_LABELS[stageKey]);
                recalculateCountersAndPercent();
            },

            initChunks(count, chunkRanges = []) {
                totalChunks = Math.max(1, Number(count) || 1);
                chunksState = Array.from({ length: totalChunks }, (_, idx) => ({
                    range: chunkRanges[idx] || '',
                    status: 'pending',
                    detail: '',
                    model: '',
                    statusText: 'Đang chờ đến lượt'
                }));

                if (trackerChunksGrid) {
                    trackerChunksGrid.innerHTML = '';
                    for (let i = 0; i < totalChunks; i++) {
                        const pill = document.createElement('span');
                        pill.className = 'chunk-pill pending';
                        pill.setAttribute('data-chunk', String(i));
                        trackerChunksGrid.appendChild(pill);
                        renderChunkPill(i);
                    }
                }
                if (trackerChunksWrap) {
                    trackerChunksWrap.style.display = 'block';
                }
                recalculateCountersAndPercent();
            },

            updateChunk(index, status, detailText = '', extraMeta = {}) {
                if (index < 0 || index >= chunksState.length) return;
                const c = chunksState[index];
                c.status = status;
                if (detailText !== undefined && detailText !== null) c.detail = detailText;
                if (extraMeta && extraMeta.model) c.model = extraMeta.model;
                if (extraMeta && extraMeta.statusText) c.statusText = extraMeta.statusText;
                else if (status === 'running') c.statusText = 'Đang quét AI';
                else if (status === 'retrying') c.statusText = `Đang thử lại (${detailText || 'đổi model'})`;
                else if (status === 'done') c.statusText = `Hoàn tất (${detailText || 'xong'})`;
                else if (status === 'error') c.statusText = 'Gặp lỗi khi quét';

                renderChunkPill(index);

                const { doneChunks } = recalculateCountersAndPercent();
                const remainingChunks = Math.max(0, totalChunks - doneChunks);

                if (status !== 'error') {
                    setStageVisual('step1', 'running', `Bước 1: Quét AI (${doneChunks}/${totalChunks})`);
                    if (trackerActiveTask) {
                        trackerActiveTask.textContent = remainingChunks > 0
                            ? `Đang chạy: Bước 1 - Quét AI (còn ${remainingChunks}/${totalChunks} phân đoạn)`
                            : `Đang tổng hợp kết quả Bước 1 (${totalChunks}/${totalChunks} phân đoạn)...`;
                    }
                }
            },

            cancelWaiting(message) {
                isFinished = true;
                stopTimer();
                setDotState('waiting');
                if (currentStageKey) {
                    setStageVisual(currentStageKey, 'waiting', 'Đã dừng chờ');
                }
                if (trackerActiveTask) {
                    trackerActiveTask.textContent = message || '⏸️ Đã hủy duyệt kịch bản — Quy trình đang ở trạng thái chờ.';
                }
            },

            finishAll(success, message) {
                isFinished = true;
                stopTimer();

                if (success) {
                    setDotState('success');
                    const chunkUnitsTotal = totalChunks > 0 ? totalChunks : 1;
                    const totalUnits = chunkUnitsTotal + 6;
                    if (trackerDoneCount) trackerDoneCount.textContent = `${totalUnits} / ${totalUnits}`;
                    if (trackerRemainCount) trackerRemainCount.textContent = '0';
                    if (trackerProgressFill) {
                        trackerProgressFill.classList.remove('error');
                        trackerProgressFill.style.width = '100%';
                    }
                    if (logProgressBadge) {
                        logProgressBadge.style.display = 'inline-block';
                        logProgressBadge.textContent = '100%';
                    }
                    if (trackerActiveTask) {
                        trackerActiveTask.textContent = message || 'Hoàn tất toàn bộ quy trình!';
                    }
                } else {
                    setDotState('error');
                    if (currentStageKey) {
                        setStageVisual(currentStageKey, 'error', `${DEFAULT_STAGE_LABELS[currentStageKey]} (Lỗi)`);
                    }
                    if (trackerProgressFill) {
                        trackerProgressFill.classList.add('error');
                    }
                    if (trackerActiveTask) {
                        trackerActiveTask.textContent = message || 'Quy trình bị dừng do gặp lỗi';
                    }
                }
            }
        };
    })();

    if (btnToggleTracker && liveTracker) {
        btnToggleTracker.addEventListener('click', () => {
            liveTracker.classList.toggle('collapsed');
        });
    }

    function setProcessingState(active, buttonText = "⚡ Phân Tích Hành Vi, Tạo SRT & Voice") {
        isProcessing = active;
        btnProcess.disabled = active;
        btnSpinner.style.display = active ? 'inline-block' : 'none';
        btnText.textContent = buttonText;
        if (logStatusDot) {
            if (active) {
                logStatusDot.className = 'log-status-dot running';
            } else if (!logStatusDot.classList.contains('error')) {
                logStatusDot.className = 'log-status-dot';
            }
        }
        if (!active) hideProgress();
    }

    function formatBytes(bytes) {
        if (!bytes || bytes === 0) return '0 B';
        const k = 1024;
        const sizes = ['B', 'KB', 'MB', 'GB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
    }

    function formatSecondsToMMSS(seconds) {
        if (!seconds || isNaN(seconds) || seconds <= 0) return "00:00";
        const totalSecs = Math.round(seconds);
        const mins = Math.floor(totalSecs / 60);
        const secs = totalSecs % 60;
        return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }

    function hexToRgb(hex) {
        const clean = (hex || '#FFFFFF').replace('#', '');
        return {
            r: parseInt(clean.substring(0, 2), 16) || 255,
            g: parseInt(clean.substring(2, 4), 16) || 255,
            b: parseInt(clean.substring(4, 6), 16) || 255
        };
    }

    function escapeXml(unsafe) {
        return (unsafe || '').replace(/[<>&'"]/g, (c) => {
            switch (c) {
                case '<': return '&lt;';
                case '>': return '&gt;';
                case '&': return '&amp;';
                case '\'': return '&apos;';
                case '"': return '&quot;';
            }
        });
    }

    const sleep = ms => new Promise(res => setTimeout(res, ms));

    // ==========================================
    // EVENT LISTENERS
    // ==========================================
    toggleApiKeyBtn.addEventListener('click', () => {
        if (apiKeyInput.type === 'password') {
            apiKeyInput.type = 'text';
            toggleApiKeyBtn.textContent = '🔒';
        } else {
            apiKeyInput.type = 'password';
            toggleApiKeyBtn.textContent = '👁️';
        }
    });

    apiKeyInput.addEventListener('change', saveSettings);

    if (modelNameInput) {
        modelNameInput.addEventListener('input', saveSettings);
        modelNameInput.addEventListener('change', () => {
            saveSettings();
            addLog(`Đã đặt mô hình AI: ${modelNameInput.value.trim()}`, "info");
        });
    }

    if (btnFetchModels) {
        btnFetchModels.addEventListener('click', fetchAvailableModels);
    }

    getApiKeyLink.addEventListener('click', () => {
        csInterface.openURLInDefaultBrowser("https://aistudio.google.com/app/apikey");
    });

    targetLanguageSelect.addEventListener('change', () => {
        if (targetLanguageSelect.value === 'custom') {
            customLanguageInput.style.display = 'block';
            customLanguageInput.focus();
        } else {
            customLanguageInput.style.display = 'none';
        }
        saveSettings();
    });

    customLanguageInput.addEventListener('change', saveSettings);

    if (personaModeSelect) {
        personaModeSelect.addEventListener('change', () => {
            const mode = personaModeSelect.value;
            updatePersonaUI(mode);
            if (mode === 'us_senior_diy') {
                systemPromptInput.value = US_SENIOR_DIY_SYSTEM_PROMPT;
                saveSettings();
                addLog("🛠️ Đã chọn phong cách Creative Inventions.", "info");
            } else {
                systemPromptInput.value = DEFAULT_SYSTEM_PROMPT;
                saveSettings();
                addLog("Đã chọn phong cách mô tả hành động tiêu chuẩn (Standard Action Recognition).", "info");
            }
        });
    }

    if (storyContextInput) {
        storyContextInput.addEventListener('change', saveSettings);
        storyContextInput.addEventListener('input', saveSettings);
    }

    systemPromptInput.addEventListener('change', saveSettings);
    enableFfmpegCheckbox.addEventListener('change', saveSettings);

    if (autoInsertTimeline) {
        autoInsertTimeline.addEventListener('change', () => {
            saveSettings();
            updateStyleControlsVisibility();
        });
    }

    if (insertMode) insertMode.addEventListener('change', saveSettings);
    if (subFont) subFont.addEventListener('change', saveSettings);
    if (subSize) subSize.addEventListener('change', saveSettings);

    if (subColor) {
        subColor.addEventListener('input', () => {
            if (subColorHex) subColorHex.textContent = subColor.value.toUpperCase();
        });
        subColor.addEventListener('change', saveSettings);
    }

    if (subStrokeColor) {
        subStrokeColor.addEventListener('input', () => {
            if (subStrokeColorHex) subStrokeColorHex.textContent = subStrokeColor.value.toUpperCase();
        });
        subStrokeColor.addEventListener('change', saveSettings);
    }

    if (subStrokeWidth) subStrokeWidth.addEventListener('change', saveSettings);
    if (subPosY) subPosY.addEventListener('change', saveSettings);
    if (maxCharsPerLine) maxCharsPerLine.addEventListener('change', saveSettings);

    resetPromptBtn.addEventListener('click', () => {
        if (personaModeSelect) personaModeSelect.value = 'standard';
        updatePersonaUI('standard');
        systemPromptInput.value = DEFAULT_SYSTEM_PROMPT;
        saveSettings();
        addLog("Đã khôi phục chế độ Tiêu chuẩn và System Prompt mặc định.", "info");
    });

    btnClearLog.addEventListener('click', clearLog);

    if (btnCopyLog) {
        btnCopyLog.addEventListener('click', () => {
            const lines = Array.from(statusLog.querySelectorAll('.log-line')).map(el => {
                const t = el.querySelector('.log-time')?.textContent || '';
                const tag = el.querySelector('.log-tag')?.textContent || '';
                const msg = el.querySelector('.log-msg')?.textContent || el.textContent || '';
                return t ? `[${t}] [${tag}] ${msg}` : msg;
            });
            const fullText = lines.join('\r\n');
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(fullText).catch(() => {});
            } else {
                const ta = document.createElement('textarea');
                ta.value = fullText;
                document.body.appendChild(ta);
                ta.select();
                document.execCommand('copy');
                document.body.removeChild(ta);
            }
            const origLabel = btnCopyLog.textContent;
            btnCopyLog.textContent = '✓ Đã copy';
            setTimeout(() => { btnCopyLog.textContent = origLabel; }, 1400);
        });
    }

    if (btnExpandLog && logPanel) {
        btnExpandLog.addEventListener('click', () => {
            const isExp = logPanel.classList.toggle('expanded');
            btnExpandLog.textContent = isExp ? '⤡ Thu gọn' : '⤢ Mở rộng';
            statusLog.scrollTop = statusLog.scrollHeight;
        });
    }

    if (toggleStyleSectionBtn && styleSectionCard) {
        toggleStyleSectionBtn.addEventListener('click', () => {
            styleSectionCard.classList.toggle('collapsed');
        });
    }

    // ElevenLabs UI Event Listeners
    if (toggleElevenSectionBtn && elevenSectionCard) {
        toggleElevenSectionBtn.addEventListener('click', () => {
            elevenSectionCard.classList.toggle('collapsed');
        });
    }

    if (enableElevenTts) {
        enableElevenTts.addEventListener('change', () => {
            updateElevenEnabledUI();
            saveSettings();
        });
    }

    if (toggleElevenApiKeyBtn && elevenApiKeyInput) {
        toggleElevenApiKeyBtn.addEventListener('click', () => {
            if (elevenApiKeyInput.type === 'password') {
                elevenApiKeyInput.type = 'text';
                toggleElevenApiKeyBtn.textContent = '🔒';
            } else {
                elevenApiKeyInput.type = 'password';
                toggleElevenApiKeyBtn.textContent = '👁️';
            }
        });
    }

    if (elevenApiKeyInput) {
        elevenApiKeyInput.addEventListener('change', saveSettings);
        elevenApiKeyInput.addEventListener('input', saveSettings);
    }

    if (getElevenApiKeyLink) {
        getElevenApiKeyLink.addEventListener('click', () => {
            csInterface.openURLInDefaultBrowser("https://elevenlabs.io/app/settings/api-keys");
        });
    }

    if (btnLoadElevenData) {
        btnLoadElevenData.addEventListener('click', () => loadElevenLabsData(false));
    }

    if (elevenVoiceIdSelect) {
        elevenVoiceIdSelect.addEventListener('change', () => {
            stopVoicePreview();
            saveSettings();
        });
    }

    if (btnPreviewVoice) {
        btnPreviewVoice.addEventListener('click', previewSelectedVoice);
    }

    if (elevenModelIdSelect) {
        elevenModelIdSelect.addEventListener('change', () => {
            updateElevenModelDescUI();
            saveSettings();
        });
    }

    [elevenStability, elevenSimilarity, elevenStyle, elevenSpeed].forEach(slider => {
        if (!slider) return;
        slider.addEventListener('input', () => {
            updateElevenSliderReadouts();
            saveSettings();
        });
        slider.addEventListener('change', saveSettings);
    });

    if (elevenSpeakerBoost) {
        elevenSpeakerBoost.addEventListener('change', saveSettings);
    }

    if (btnResetElevenVoice) {
        btnResetElevenVoice.addEventListener('click', () => {
            if (elevenStability) elevenStability.value = String(DEFAULT_ELEVEN_VOICE_SETTINGS.stability);
            if (elevenSimilarity) elevenSimilarity.value = String(DEFAULT_ELEVEN_VOICE_SETTINGS.similarity_boost);
            if (elevenStyle) elevenStyle.value = String(DEFAULT_ELEVEN_VOICE_SETTINGS.style);
            if (elevenSpeed) elevenSpeed.value = String(DEFAULT_ELEVEN_VOICE_SETTINGS.speed);
            if (elevenSpeakerBoost) elevenSpeakerBoost.checked = DEFAULT_ELEVEN_VOICE_SETTINGS.use_speaker_boost;
            updateElevenSliderReadouts();
            saveSettings();
            addLog("↺ Đã khôi phục thông số giọng ElevenLabs về chuẩn giọng kể chuyện trầm ấm (0.50 / 0.75 / 0.15 / 1.00x).", "info");
        });
    }

    // Post-Audio Mastering & Auto-Ducking Event Listeners
    if (enableVoiceMastering) {
        enableVoiceMastering.addEventListener('change', saveSettings);
    }
    if (enableAutoDucking) {
        enableAutoDucking.addEventListener('change', () => {
            updatePostAudioSettingsUI();
            saveSettings();
        });
    }
    if (duckAmountDb) {
        duckAmountDb.addEventListener('input', () => {
            updatePostAudioSettingsUI();
            saveSettings();
        });
        duckAmountDb.addEventListener('change', saveSettings);
    }
    if (duckFadeSec) {
        duckFadeSec.addEventListener('change', saveSettings);
    }
    if (btnReapplyAutoDucking) {
        btnReapplyAutoDucking.addEventListener('click', () => {
            reapplyAutoDuckingStandalone();
        });
    }

    // Nạp phiên gần nhất (Tab 1)
    if (btnLoadLastSession) {
        btnLoadLastSession.addEventListener('click', () => {
            loadLastSavedSessionToReview();
        });
    }

    // 4-Tab Navigation & Quick Overview Listeners
    document.querySelectorAll('.main-tab-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const tab = btn.getAttribute('data-tab');
            if (tab) switchMainTab(tab);
        });
    });

    if (headerElevenBadge) {
        headerElevenBadge.addEventListener('click', () => switchMainTab('voice'));
    }
    if (quickChipModel) {
        quickChipModel.addEventListener('click', () => switchMainTab('settings'));
    }
    if (quickChipPersona) {
        quickChipPersona.addEventListener('click', () => switchMainTab('settings'));
    }
    if (quickChipVoice) {
        quickChipVoice.addEventListener('click', () => switchMainTab('voice'));
    }
    if (btnQuickJumpVoice) {
        btnQuickJumpVoice.addEventListener('click', () => switchMainTab('voice'));
    }
    if (btnQuickJumpSettings) {
        btnQuickJumpSettings.addEventListener('click', () => switchMainTab('settings'));
    }
    if (btnEmptyGoRun) {
        btnEmptyGoRun.addEventListener('click', () => switchMainTab('run'));
    }
    if (quickElevenToggle) {
        quickElevenToggle.addEventListener('change', () => {
            if (enableElevenTts) {
                enableElevenTts.checked = quickElevenToggle.checked;
            }
            updateElevenEnabledUI();
            saveSettings();
        });
    }
    if (subTabScriptBtn) {
        subTabScriptBtn.addEventListener('click', () => switchReviewSubTab('script'));
    }
    if (subTabChaptersBtn) {
        subTabChaptersBtn.addEventListener('click', () => switchReviewSubTab('chapters'));
    }

    if (btnCopyChapters) {
        btnCopyChapters.addEventListener('click', () => {
            if (!latestVideoChapters || latestVideoChapters.length === 0) return;
            const text = formatChaptersTextFile(latestVideoChapters);
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(text).catch(() => {});
            } else {
                const ta = document.createElement('textarea');
                ta.value = text;
                document.body.appendChild(ta);
                ta.select();
                document.execCommand('copy');
                document.body.removeChild(ta);
            }
            const orig = btnCopyChapters.textContent;
            btnCopyChapters.textContent = '✓ Đã copy Chapters';
            setTimeout(() => { btnCopyChapters.textContent = orig; }, 1400);
        });
    }

    if (btnReinsertChapterMarkers) {
        btnReinsertChapterMarkers.addEventListener('click', async () => {
            if (!latestVideoChapters || latestVideoChapters.length === 0) return;
            btnReinsertChapterMarkers.disabled = true;
            try {
                const chaptersJsonEscaped = JSON.stringify(latestVideoChapters).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
                const chRes = await callExtendScript(
                    `insertChapterMarkersToTimeline("${chaptersJsonEscaped}", ${latestTimelineOffsetSec})`
                );
                if (chRes && chRes.success) {
                    addLog(`📍 ${chRes.message}`, "success");
                    const orig = btnReinsertChapterMarkers.textContent;
                    btnReinsertChapterMarkers.textContent = '✓ Đã gắn Markers';
                    setTimeout(() => { btnReinsertChapterMarkers.textContent = orig; }, 1600);
                } else {
                    addLog(`⚠️ Không thể gắn Chapter Markers: ${(chRes && (chRes.error || chRes.message)) || 'Lỗi Premiere'}`, "warning");
                }
            } catch (err) {
                addLog(`❌ Lỗi gắn lại Chapter Markers: ${err.message}`, "error");
            } finally {
                btnReinsertChapterMarkers.disabled = latestVideoChapters.length === 0;
            }
        });
    }

    // Script Review Tab Controls
    if (btnReopenReviewModal) {
        btnReopenReviewModal.addEventListener('click', () => {
            switchMainTab('review');
            switchReviewSubTab('script');
            if (reviewModalAlert) reviewModalAlert.style.display = 'none';
        });
    }

    if (btnReviewMinimize) {
        btnReviewMinimize.addEventListener('click', () => {
            switchMainTab('run');
        });
    }

    if (btnReviewSelectAll) {
        btnReviewSelectAll.addEventListener('click', () => setAllReviewChecked(true));
    }

    if (btnReviewDeselectAll) {
        btnReviewDeselectAll.addEventListener('click', () => setAllReviewChecked(false));
    }

    if (btnReviewInvert) {
        btnReviewInvert.addEventListener('click', invertReviewSelection);
    }

    if (btnReviewBalancedRandom) {
        btnReviewBalancedRandom.addEventListener('click', () => {
            const targetVal = randomSelectCountInput ? randomSelectCountInput.value : 20;
            selectBalancedRandomSegments(targetVal);
        });
    }

    if (randomSelectCountInput) {
        randomSelectCountInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                selectBalancedRandomSegments(randomSelectCountInput.value);
            }
        });
    }

    if (btnToggleReviewVi) {
        btnToggleReviewVi.addEventListener('click', () => {
            showReviewViRef = !showReviewViRef;
            try { localStorage.setItem('actionsub_show_review_vi', String(showReviewViRef)); } catch (e) {}
            updateReviewViVisibilityUI();
        });
    }

    if (btnFixCrampedTiming) {
        btnFixCrampedTiming.addEventListener('click', () => autoSpreadCrampedReviewItems());
    }

    if (btnReviewCancel) {
        btnReviewCancel.addEventListener('click', () => finalizeReviewModal('cancel'));
    }

    if (btnReviewSubOnly) {
        btnReviewSubOnly.addEventListener('click', () => finalizeReviewModal('sub_only'));
    }

    if (btnReviewApproveVoice) {
        btnReviewApproveVoice.addEventListener('click', () => finalizeReviewModal('approve_voice'));
    }

    btnProcess.addEventListener('click', () => {
        if (!isProcessing) {
            startWorkflow();
        }
    });

    // ==========================================
    // EXTENDSCRIPT COMMUNICATION PROMISE
    // ==========================================
    function callExtendScript(script) {
        return new Promise((resolve, reject) => {
            csInterface.evalScript(script, (result) => {
                if (result === 'EvalScript error.' || result === undefined) {
                    reject(new Error("Lỗi thực thi ExtendScript trong Premiere Pro."));
                    return;
                }
                try {
                    const parsed = JSON.parse(result);
                    resolve(parsed);
                } catch (e) {
                    resolve({ raw: result });
                }
            });
        });
    }

    // ==========================================
    // FFMPEG & FFPROBE HELPERS
    // ==========================================
    let cachedNvencSupport = null;

    function checkFfmpegAvailable() {
        return new Promise((resolve) => {
            if (!child_process) return resolve(false);
            child_process.exec('ffmpeg -version', (err) => {
                resolve(!err);
            });
        });
    }

    function checkNvencSupport() {
        if (cachedNvencSupport !== null) return Promise.resolve(cachedNvencSupport);
        if (!child_process) return Promise.resolve(false);
        return new Promise((resolve) => {
            child_process.exec('ffmpeg -f lavfi -i testsrc=duration=1:size=480x270:rate=10 -c:v h264_nvenc -f null -', (err) => {
                cachedNvencSupport = !err;
                resolve(cachedNvencSupport);
            });
        });
    }

    function getEncoderParams(useNvenc) {
        if (useNvenc) {
            return ['-c:v', 'h264_nvenc', '-preset', 'p1', '-cq', '28'];
        } else {
            return ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', '-threads', '0'];
        }
    }

    function runFfmpegCommand(args) {
        return new Promise((resolve, reject) => {
            const proc = child_process.spawn('ffmpeg', args);
            let stderrData = '';
            proc.stderr.on('data', (d) => {
                stderrData += d.toString();
            });
            proc.on('error', (err) => reject(err));
            proc.on('close', (code) => {
                if (code === 0) {
                    resolve();
                } else {
                    reject(new Error(`Lệnh FFmpeg thất bại (code ${code}): ${stderrData.slice(-600)}`));
                }
            });
        });
    }

    async function runFfmpegWithEncoder(buildArgsFn) {
        const hasNvenc = await checkNvencSupport();
        if (hasNvenc) {
            try {
                const nvencArgs = buildArgsFn(true);
                await runFfmpegCommand(nvencArgs);
                return;
            } catch (err) {
                console.warn("NVENC encoder failed, falling back to libx264:", err.message);
            }
        }
        const cpuArgs = buildArgsFn(false);
        await runFfmpegCommand(cpuArgs);
    }

    /**
     * Đo thời lượng thực tế chính xác đến từng mili-giây (actualDurationSec) của file video bằng ffprobe / ffmpeg -i
     */
    function getActualVideoDurationSec(filePath) {
        return new Promise((resolve) => {
            if (!child_process || !filePath || !fs.existsSync(filePath)) {
                return resolve(0);
            }
            child_process.execFile('ffprobe', [
                '-v', 'error',
                '-show_entries', 'format=duration',
                '-of', 'default=noprint_wrappers=1:nokey=1',
                filePath
            ], (err, stdout) => {
                if (!err && stdout) {
                    const parsed = parseFloat(String(stdout).trim());
                    if (!isNaN(parsed) && parsed > 0) {
                        return resolve(parsed);
                    }
                }
                child_process.execFile('ffmpeg', ['-i', filePath], (_err2, _stdout2, stderr2) => {
                    const text = String(stderr2 || '');
                    const m = text.match(/Duration:\s*(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/i);
                    if (m) {
                        const h = parseInt(m[1], 10);
                        const min = parseInt(m[2], 10);
                        const s = parseFloat(m[3]);
                        const totalSec = h * 3600 + min * 60 + s;
                        if (!isNaN(totalSec) && totalSec > 0) {
                            return resolve(totalSec);
                        }
                    }
                    resolve(0);
                });
            });
        });
    }

    /**
     * Thư mục làm việc tạm thời riêng biệt để tránh bị Windows Temp Cleaner / Storage Sense tự động xoá file .mp4 khi đang chờ AI xử lý
     */
    function getSafeWorkDir() {
        try {
            const baseDir = (os && typeof os.homedir === 'function') ? os.homedir() : os.tmpdir();
            const workDir = path.join(baseDir, '.actionsub_gemini_work');
            if (!fs.existsSync(workDir)) {
                fs.mkdirSync(workDir, { recursive: true });
            }
            return workDir;
        } catch (e) {
            return os.tmpdir();
        }
    }

    /**
     * Nén trực tiếp 1 clip bằng FFmpeg (480x270, 10fps, yuv420p, No Audio) kèm cơ chế đảm bảo file > 1KB cho clip ngắn
     */
    async function encodeSingleClipGuaranteed(clip, partPath, clipIndex, uniqueSuffix, tempFilesTracker) {
        const tempDir = getSafeWorkDir();
        const srcIn = (clip.srcIn !== undefined) ? Number(clip.srcIn) : (Number(clip.inPoint) || 0);
        const srcOut = (clip.srcOut !== undefined) ? Number(clip.srcOut) : (Number(clip.outPoint) || 0);
        const seqStart = (clip.seqStart !== undefined) ? Number(clip.seqStart) : (Number(clip.start) || 0);
        const seqEnd = (clip.seqEnd !== undefined) ? Number(clip.seqEnd) : (Number(clip.end) || 0);

        const sourceDuration = (srcOut > srcIn) ? (srcOut - srcIn) : (Number(clip.duration) || 1.0);
        const timelineDuration = (seqEnd > seqStart) ? (seqEnd - seqStart) : (Number(clip.duration) || sourceDuration || 1.0);
        const clipDuration = Math.max(0.2, timelineDuration);

        const ptsExpr = (sourceDuration > 0.05 && Math.abs(timelineDuration - sourceDuration) > 0.05)
            ? `setpts=${(timelineDuration / sourceDuration).toFixed(4)}*(PTS-STARTPTS)`
            : 'setpts=PTS-STARTPTS';

        const vfFilter = `${ptsExpr},scale=480:270:force_original_aspect_ratio=decrease,pad=480:270:(ow-iw)/2:(oh-ih)/2,fps=10`;

        const buildArgs = (useLegacyVsync = false) => {
            const args = ['-y'];
            if (srcIn > 0) args.push('-ss', String(srcIn));
            if (srcOut > srcIn) args.push('-to', String(srcOut));
            args.push(
                '-i', clip.mediaPath,
                '-t', clipDuration.toFixed(4),
                '-c:v', 'libx264',
                '-preset', 'ultrafast',
                '-crf', '28',
                '-vf', vfFilter,
                '-pix_fmt', 'yuv420p',
                '-video_track_timescale', '10000'
            );
            if (useLegacyVsync) {
                args.push('-vsync', 'cfr');
            } else {
                args.push('-fps_mode', 'cfr');
            }
            args.push('-an', '-movflags', '+faststart', partPath);
            return args;
        };

        try {
            try {
                await runFfmpegCommand(buildArgs(false));
            } catch (errPrimary) {
                await runFfmpegCommand(buildArgs(true));
            }
        } catch (e) {
            // Chuyển sang fallback lặp 1 frame bên dưới nếu clip cực ngắn
        }

        if (!fs.existsSync(partPath) || fs.statSync(partPath).size < 1024) {
            const tempFramePath = path.join(tempDir, `temp_frame_${clipIndex}_${uniqueSuffix}.jpg`);
            tempFilesTracker.push(tempFramePath);

            try {
                const extractArgs = ['-y'];
                if (srcIn > 0) extractArgs.push('-ss', String(srcIn));
                extractArgs.push(
                    '-i', clip.mediaPath,
                    '-frames:v', '1',
                    '-update', '1',
                    '-vf', 'scale=480:270:force_original_aspect_ratio=decrease,pad=480:270:(ow-iw)/2:(oh-ih)/2',
                    tempFramePath
                );
                await runFfmpegCommand(extractArgs);
            } catch (e1) {}

            if (fs.existsSync(tempFramePath) && fs.statSync(tempFramePath).size >= 100) {
                try {
                    await runFfmpegCommand([
                        '-y',
                        '-loop', '1',
                        '-i', tempFramePath,
                        '-t', clipDuration.toFixed(4),
                        '-c:v', 'libx264',
                        '-preset', 'ultrafast',
                        '-crf', '28',
                        '-vf', 'setpts=PTS-STARTPTS,scale=480:270:force_original_aspect_ratio=decrease,pad=480:270:(ow-iw)/2:(oh-ih)/2,fps=10',
                        '-pix_fmt', 'yuv420p',
                        '-video_track_timescale', '10000',
                        '-an',
                        '-movflags', '+faststart',
                        partPath
                    ]);
                } catch (eLoop) {}
                try { if (fs.existsSync(tempFramePath)) fs.unlinkSync(tempFramePath); } catch (eDel) {}
            }

            if (!fs.existsSync(partPath) || fs.statSync(partPath).size < 1024) {
                await runFfmpegCommand([
                    '-y',
                    '-f', 'lavfi',
                    '-i', 'color=c=black:s=480x270:r=10',
                    '-t', clipDuration.toFixed(4),
                    '-c:v', 'libx264',
                    '-preset', 'ultrafast',
                    '-crf', '28',
                    '-pix_fmt', 'yuv420p',
                    '-video_track_timescale', '10000',
                    '-an',
                    '-movflags', '+faststart',
                    partPath
                ]);
            }
        }
    }

    // ==========================================
    // BƯỚC 1A: NÉN TRỰC TIẾP CÁC FILE VIDEO CLIP BẰNG FFMPEG (KHÔNG XUẤT FILE TỪ PREMIERE)
    // ==========================================
    async function prepareMasterVideoForAI(clips, useFfmpeg, tempFilesTracker, clipInfo = null) {
        const hasFfmpeg = await checkFfmpegAvailable();
        const tempDir = getSafeWorkDir();
        const uniqueSuffix = `${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

        // TRƯỜNG HỢP 1: Nhiều clip trên Timeline -> Nén trực tiếp từng file video và ghép nối bằng FFmpeg
        if (clips.length > 1) {
            if (!hasFfmpeg) {
                addLog("Cảnh báo: Phát hiện nhiều clip trên Timeline nhưng máy chưa cài FFmpeg. Buộc gửi clip đầu tiên.", "warning");
                return clips[0].mediaPath;
            }

            addLog(`Đang nén trực tiếp ${clips.length} clip video (480x270, 10fps, yuv420p, No Audio) bằng FFmpeg...`, "info");
            setProgress(10);

            const partFiles = [];
            const firstSeqStart = (clips[0].seqStart !== undefined) ? Number(clips[0].seqStart) : (Number(clips[0].start) || 0);
            let timelineCursor = firstSeqStart;

            for (let i = 0; i < clips.length; i++) {
                const clip = clips[i];
                const clipSeqStart = (clip.seqStart !== undefined) ? Number(clip.seqStart) : ((clip.start !== undefined) ? Number(clip.start) : timelineCursor);
                const clipSeqEnd = (clip.seqEnd !== undefined) ? Number(clip.seqEnd) : ((clip.end !== undefined) ? Number(clip.end) : (clipSeqStart + (Number(clip.duration) || 0)));

                // Bù khoảng trống (Gap > 0.1s) giữa 2 clip trên Timeline nếu có
                if (i > 0 && clipSeqStart > timelineCursor + 0.1) {
                    const gapSec = clipSeqStart - timelineCursor;
                    const gapPath = path.join(tempDir, `actionsub_gap_${i}_${uniqueSuffix}.mp4`);
                    tempFilesTracker.push(gapPath);
                    await runFfmpegCommand([
                        '-y',
                        '-f', 'lavfi',
                        '-i', 'color=c=black:s=480x270:r=10',
                        '-t', gapSec.toFixed(4),
                        '-c:v', 'libx264',
                        '-preset', 'ultrafast',
                        '-crf', '28',
                        '-pix_fmt', 'yuv420p',
                        '-video_track_timescale', '10000',
                        '-an',
                        '-movflags', '+faststart',
                        gapPath
                    ]);
                    if (fs.existsSync(gapPath) && fs.statSync(gapPath).size >= 512) {
                        partFiles.push(gapPath);
                    }
                    timelineCursor = clipSeqStart;
                }

                const partPath = path.join(tempDir, `actionsub_part_${i}_${uniqueSuffix}.mp4`);
                tempFilesTracker.push(partPath);

                await encodeSingleClipGuaranteed(clip, partPath, i, uniqueSuffix, tempFilesTracker);
                partFiles.push(partPath);

                const clipTimelineDur = (clipSeqEnd > clipSeqStart) ? (clipSeqEnd - clipSeqStart) : (Number(clip.duration) || 0);
                if (clipSeqEnd > timelineCursor) {
                    timelineCursor = clipSeqEnd;
                } else {
                    timelineCursor += clipTimelineDur;
                }

                const clipPct = Math.floor(10 + ((i + 1) / clips.length) * 10);
                setProgress(clipPct);
                addLog(`Đã nén [${i + 1}/${clips.length}] clip...`, "dim");
            }

            const listFilePath = path.join(tempDir, `concat_list_${uniqueSuffix}.txt`);
            tempFilesTracker.push(listFilePath);
            const listContent = partFiles.map(p => `file '${p.replace(/\\/g, '/')}'`).join('\n');
            fs.writeFileSync(listFilePath, listContent, 'utf8');

            const finalConcatPath = path.join(tempDir, `final_merged_video_${uniqueSuffix}.mp4`);
            tempFilesTracker.push(finalConcatPath);

            await runFfmpegCommand([
                '-f', 'concat',
                '-safe', '0',
                '-i', listFilePath,
                '-c', 'copy',
                '-y',
                finalConcatPath
            ]);

            for (const part of partFiles) {
                try { if (fs.existsSync(part)) fs.unlinkSync(part); } catch (e) {}
            }
            try { if (fs.existsSync(listFilePath)) fs.unlinkSync(listFilePath); } catch (e) {}

            if (!fs.existsSync(finalConcatPath) || fs.statSync(finalConcatPath).size < 1024) {
                throw new Error("File ghép nối tổng thể không hợp lệ hoặc dưới 1KB.");
            }

            const finalSize = fs.statSync(finalConcatPath).size;
            const measuredMasterDur = await getActualVideoDurationSec(finalConcatPath);
            if (clipInfo && measuredMasterDur > 0) {
                clipInfo.verifiedMasterDurationSec = measuredMasterDur;
            }
            addLog(`✓ Đã nén & ghép nối trực tiếp [${clips.length}/${clips.length}] clip (${formatBytes(finalSize)}, thời lượng: ${measuredMasterDur.toFixed(2)}s)!`, "success");
            return finalConcatPath;
        }

        // TRƯỜNG HỢP 2: Chỉ có 1 clip duy nhất -> Nén trực tiếp file video bằng FFmpeg
        const singleClip = clips[0];
        if (!useFfmpeg || !hasFfmpeg) {
            return singleClip.mediaPath;
        }

        addLog("Đang nén trực tiếp file video (480x270, 10fps, yuv420p, No Audio) bằng FFmpeg...", "info");
        setProgress(15, true);

        const tempOutputPath = path.join(tempDir, `master_video_${uniqueSuffix}.mp4`);
        tempFilesTracker.push(tempOutputPath);

        await encodeSingleClipGuaranteed(singleClip, tempOutputPath, 0, uniqueSuffix, tempFilesTracker);

        if (fs.existsSync(tempOutputPath) && fs.statSync(tempOutputPath).size >= 1024) {
            const measuredDur = await getActualVideoDurationSec(tempOutputPath);
            if (clipInfo && measuredDur > 0) {
                clipInfo.verifiedMasterDurationSec = measuredDur;
            }
            addLog(`✓ Đã nén trực tiếp video thành công (${formatBytes(fs.statSync(tempOutputPath).size)})!`, "success");
            return tempOutputPath;
        }

        return singleClip.mediaPath;
    }

    // ==========================================
    // BƯỚC 1B: CHUẨN HÓA PROXY 1 LẦN DUY NHẤT (GLOBAL TIMECODE BURN-IN CFR 5FPS) & CẮT PHÂN ĐOẠN CHUẨN XÁC
    // ==========================================
    function resolveExtensionPresetPath() {
        try {
            let extRoot = csInterface.getSystemPath(SystemPath.EXTENSION) || '';
            extRoot = extRoot.replace(/^file:\/\//i, '');
            if (/^\/[A-Za-z]:/.test(extRoot)) {
                extRoot = extRoot.slice(1);
            }
            if (!extRoot) return '';
            return path.normalize(path.join(extRoot, 'presets', 'ai_fast_proxy.epr'));
        } catch (e) {
            return '';
        }
    }

    async function tryExportPremiereDirectProxy(tempFilesTracker) {
        const presetPath = resolveExtensionPresetPath();
        if (!presetPath || !fs.existsSync(presetPath)) {
            return { success: false, error: `Không tìm thấy preset EPR tại: ${presetPath || '(rỗng)'}` };
        }

        const tempDir = getSafeWorkDir();
        const uniqueSuffix = `${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
        const rawProxyPath = path.join(tempDir, `premiere_entire_proxy_${uniqueSuffix}.mp4`);
        tempFilesTracker.push(rawProxyPath);

        const escapedOut = rawProxyPath.replace(/\\/g, '\\\\');
        const escapedPreset = presetPath.replace(/\\/g, '\\\\');

        try {
            const res = await callExtendScript(`exportSequenceProxyDirect("${escapedOut}", "${escapedPreset}")`);
            if (res && res.success && res.outputPath && fs.existsSync(res.outputPath) && fs.statSync(res.outputPath).size >= 1024) {
                if (res.outputPath !== rawProxyPath) {
                    tempFilesTracker.push(res.outputPath);
                }
                return {
                    success: true,
                    proxyPath: res.outputPath,
                    workAreaType: res.workAreaType,
                    firstClipStartSec: Number(res.firstClipStartSec) || 0,
                    sequenceDurationSec: Number(res.sequenceDurationSec) || 0,
                    sequenceEndSec: Number(res.sequenceEndSec) || 0
                };
            }
            return { success: false, error: (res && res.error) ? res.error : 'Premiere không trả về file Proxy hợp lệ.' };
        } catch (err) {
            return { success: false, error: err.message || String(err) };
        }
    }

    async function trimProxyVideoToDuration(sourceVideoPath, targetDurationSec, tempFilesTracker) {
        const tempDir = getSafeWorkDir();
        const trimmedPath = path.join(tempDir, `trimmed_proxy_${Date.now()}_${Math.random().toString(36).substring(2, 7)}.mp4`);
        tempFilesTracker.push(trimmedPath);

        try {
            await runFfmpegCommand([
                '-y',
                '-i', sourceVideoPath,
                '-t', Number(targetDurationSec).toFixed(3),
                '-c', 'copy',
                '-avoid_negative_ts', 'make_zero',
                '-movflags', '+faststart',
                trimmedPath
            ]);
            if (fs.existsSync(trimmedPath) && fs.statSync(trimmedPath).size >= 1024) {
                return trimmedPath;
            }
        } catch (eCopy) {}

        await runFfmpegCommand([
            '-y',
            '-i', sourceVideoPath,
            '-t', Number(targetDurationSec).toFixed(3),
            '-vf', 'scale=480:270',
            '-c:v', 'libx264',
            '-preset', 'ultrafast',
            '-crf', '28',
            '-pix_fmt', 'yuv420p',
            '-an',
            '-movflags', '+faststart',
            trimmedPath
        ]);

        if (!fs.existsSync(trimmedPath) || fs.statSync(trimmedPath).size < 1024) {
            return sourceVideoPath;
        }
        return trimmedPath;
    }

    /**
     * Bước chuẩn hóa Proxy 1 lần duy nhất (prepareGlobalStampedProxy):
     * - Chuẩn hóa tốc độ khung hình cố định CFR 5fps (-r 5 -fps_mode cfr / fallback -vsync cfr cho FFmpeg cũ) để xóa sổ lỗi trôi VFR.
     * - Đốt trực tiếp Đồng Hồ Toàn Cục (HH:MM:SS) của cả video lên góc trên trái bằng drawtext.
     * - BẮT BUỘC in log rõ ràng (xanh khi thành công, đỏ kèm stderr FFmpeg trước khi fallback).
     */
    async function prepareGlobalStampedProxy(sourceProxyPath, tempFilesTracker) {
        const tempDir = getSafeWorkDir();
        const uniqueSuffix = `${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
        const stampedPath = path.join(tempDir, `proxy_stamped_${uniqueSuffix}.mp4`);
        tempFilesTracker.push(stampedPath);

        const globalDrawtextVf = "scale=480:270,drawtext=fontfile='C\\:/Windows/Fonts/arial.ttf':text='%{pts\\:hms}':x=8:y=8:fontsize=26:fontcolor=yellow:box=1:boxcolor=black@0.9";
        const fallbackPlainVf = "scale=480:270";

        const buildArgs = (useDrawtext, useLegacyVsync) => {
            const args = [
                '-y',
                '-i', sourceProxyPath,
                '-r', '5'
            ];
            if (useLegacyVsync) {
                args.push('-vsync', 'cfr');
            } else {
                args.push('-fps_mode', 'cfr');
            }
            args.push(
                '-vf', useDrawtext ? globalDrawtextVf : fallbackPlainVf,
                '-c:v', 'libx264',
                '-preset', 'ultrafast',
                '-crf', '28',
                '-pix_fmt', 'yuv420p',
                '-g', '10',
                '-an',
                '-movflags', '+faststart',
                stampedPath
            );
            return args;
        };

        const runCfrCommand = async (useDrawtext) => {
            try {
                await runFfmpegCommand(buildArgs(useDrawtext, false));
            } catch (errPrimary) {
                const msg = String((errPrimary && errPrimary.message) || errPrimary);
                if (/unrecognized option.*fps_mode|option not found/i.test(msg)) {
                    await runFfmpegCommand(buildArgs(useDrawtext, true));
                } else {
                    throw errPrimary;
                }
            }
        };

        try {
            addLog("🕒 Đang chuẩn hóa Proxy 1 lần duy nhất (CFR 5fps + đốt Đồng Hồ Toàn Cục HH:MM:SS màu vàng)...", "info");
            await runCfrCommand(true);

            if (!fs.existsSync(stampedPath) || fs.statSync(stampedPath).size < 1024) {
                throw new Error("File proxy_stamped.mp4 tạo ra rỗng hoặc dưới 1KB.");
            }

            const stampedSize = fs.statSync(stampedPath).size;
            addLog(`✅ Đã đốt đồng hồ Global Timecode (CFR 5fps) lên Proxy (${formatBytes(stampedSize)})`, "success");
            return { stampedPath, hasGlobalTimecodeOverlay: true };
        } catch (drawErr) {
            const stderrDetail = String((drawErr && drawErr.message) || drawErr).trim();
            addLog(`❌ CẢNH BÁO LỖI FFMPEG DRAWTEXT: Không thể đốt đồng hồ Global Timecode! Chi tiết stderr: ${stderrDetail}`, "error");
            addLog("⚠️ Đang chuyển sang fallback tạo proxy_stamped.mp4 (CFR 5fps, không có drawtext)...", "warning");

            await runCfrCommand(false);
            if (!fs.existsSync(stampedPath) || fs.statSync(stampedPath).size < 1024) {
                throw new Error("Không thể chuẩn hóa proxy_stamped.mp4 kể cả khi fallback không drawtext.");
            }
            return { stampedPath, hasGlobalTimecodeOverlay: false };
        }
    }

    async function extractChunkFromStampedProxy(stampedProxyPath, chunkStartSec, chunkDurationSec, chunkPath) {
        const args = [
            '-y',
            '-ss', Number(chunkStartSec || 0).toFixed(3),
            '-i', stampedProxyPath,
            '-t', Number(chunkDurationSec || 90).toFixed(3),
            '-c:v', 'libx264',
            '-preset', 'ultrafast',
            '-crf', '28',
            '-pix_fmt', 'yuv420p',
            '-an',
            '-movflags', '+faststart',
            chunkPath
        ];
        await runFfmpegCommand(args);
    }

    async function segmentStampedProxyIntoChunks(stampedProxyPath, totalDuration, chunkLenSec = 90, tempFilesTracker) {
        const tempDir = getSafeWorkDir();
        const uniqueSuffix = `${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

        const measuredMasterDur = await getActualVideoDurationSec(stampedProxyPath);
        const masterDurationSec = (measuredMasterDur && measuredMasterDur > 0) ? measuredMasterDur : totalDuration;

        // Cắt các phân đoạn theo mốc toán học chính xác chunkStartSec = i * chunkLenSec
        // Gộp phần đuôi ngắn < 30s vào đoạn cuối để tránh chunk rỗng, TUYỆT ĐỐI KHÔNG cộng dồn từ ffprobe!
        const plannedWindows = [];
        let idx = 0;

        while (idx * chunkLenSec < masterDurationSec - 0.1) {
            const chunkStartSec = idx * chunkLenSec;
            const remaining = masterDurationSec - chunkStartSec;
            const chunkDurationSec = (remaining < chunkLenSec + 30) ? remaining : chunkLenSec;
            const chunkEndSec = Math.min(masterDurationSec, chunkStartSec + chunkDurationSec);

            plannedWindows.push({
                chunkIndex: idx,
                chunkStartSec: chunkStartSec,
                chunkEndSec: chunkEndSec,
                chunkDurationSec: chunkDurationSec,
                chunkLenSec: chunkLenSec
            });

            if (chunkEndSec >= masterDurationSec - 0.1) break;
            idx++;
        }

        addLog(`✂️ Đang cắt ${plannedWindows.length} phân đoạn accurate seek từ proxy_stamped.mp4 (${formatSecondsToMMSS(masterDurationSec)}, mỗi đoạn ${chunkLenSec}s, giữ nguyên Đồng Hồ Toàn Cục)...`, "info");
        setProgress(20, true);

        const chunkItems = [];

        for (let i = 0; i < plannedWindows.length; i++) {
            const win = plannedWindows[i];
            const chunkPath = path.join(tempDir, `chunk_${i}_${uniqueSuffix}.mp4`);
            tempFilesTracker.push(chunkPath);

            await extractChunkFromStampedProxy(stampedProxyPath, win.chunkStartSec, win.chunkDurationSec, chunkPath);

            if (!fs.existsSync(chunkPath) || fs.statSync(chunkPath).size < 1024) {
                throw new Error(`Phân đoạn chunk_${i} (${i + 1}/${plannedWindows.length}) tạo ra không hợp lệ hoặc dưới 1KB.`);
            }

            chunkItems.push({
                chunkIndex: i,
                chunkPath: chunkPath,
                chunkStartSec: win.chunkStartSec,
                chunkEndSec: win.chunkEndSec,
                chunkDurationSec: win.chunkDurationSec,
                chunkLenSec: win.chunkLenSec,
                startSec: win.chunkStartSec,
                durationSec: win.chunkDurationSec
            });

            addLog(`📏 Phân đoạn ${i + 1}/${plannedWindows.length}: khung giờ toàn cục ${formatSecondsToMMSS(win.chunkStartSec)} → ${formatSecondsToMMSS(win.chunkEndSec)} (${win.chunkDurationSec.toFixed(1)}s)`, "dim");
        }

        return chunkItems;
    }

    /**
     * Nén lại định dạng dự phòng trực tiếp từ proxy_stamped.mp4 nếu Google File API báo lỗi giải mã (Code 13) hoặc file chunk bị thiếu
     */
    async function reencodeFallbackVideo(sourcePath, startSec, durationSec, tempFilesTracker) {
        const tempDir = getSafeWorkDir();
        const fallbackPath = path.join(tempDir, `fallback_${Date.now()}_${Math.random().toString(36).substring(2, 7)}.mp4`);
        tempFilesTracker.push(fallbackPath);

        const args = ['-y'];
        if (startSec !== undefined && startSec > 0) args.push('-ss', Number(startSec).toFixed(3));
        args.push('-i', sourcePath);
        if (durationSec !== undefined && durationSec > 0) args.push('-t', Number(durationSec).toFixed(3));
        args.push(
            '-c:v', 'libx264',
            '-preset', 'veryfast',
            '-crf', '26',
            '-pix_fmt', 'yuv420p',
            '-g', '10',
            '-an',
            '-movflags', '+faststart',
            fallbackPath
        );

        await runFfmpegCommand(args);

        if (!fs.existsSync(fallbackPath) || fs.statSync(fallbackPath).size < 1024) {
            throw new Error("File nén dự phòng không hợp lệ hoặc dưới 1KB.");
        }

        return fallbackPath;
    }

    // ==========================================
    // HTTP UTILS (NODE.JS NATIVE HTTPS)
    // ==========================================
    function makeHttpRequest(urlStr, options = {}, postData = null) {
        return new Promise((resolve, reject) => {
            const parsedUrl = urlModule.parse(urlStr);
            const isHttps = parsedUrl.protocol === 'https:';
            const client = isHttps ? https : http;

            const reqOptions = {
                protocol: parsedUrl.protocol,
                hostname: parsedUrl.hostname,
                port: parsedUrl.port || (isHttps ? 443 : 80),
                path: parsedUrl.path,
                method: options.method || 'GET',
                headers: options.headers || {}
            };

            const req = client.request(reqOptions, (res) => {
                const chunks = [];
                res.on('data', (chunk) => chunks.push(chunk));
                res.on('end', () => {
                    const body = Buffer.concat(chunks).toString('utf8');
                    resolve({
                        statusCode: res.statusCode,
                        headers: res.headers,
                        body: body
                    });
                });
            });

            req.on('error', (err) => reject(err));

            if (postData) {
                if (Buffer.isBuffer(postData) || typeof postData === 'string') {
                    req.write(postData);
                    req.end();
                } else if (typeof postData.pipe === 'function') {
                    postData.pipe(req);
                } else {
                    req.write(postData);
                    req.end();
                }
            } else {
                req.end();
            }
        });
    }

    function makeHttpBinaryRequest(urlStr, options = {}, postData = null) {
        return new Promise((resolve, reject) => {
            const parsedUrl = urlModule.parse(urlStr);
            const isHttps = parsedUrl.protocol === 'https:';
            const client = isHttps ? https : http;

            const reqOptions = {
                protocol: parsedUrl.protocol,
                hostname: parsedUrl.hostname,
                port: parsedUrl.port || (isHttps ? 443 : 80),
                path: parsedUrl.path,
                method: options.method || 'GET',
                headers: options.headers || {}
            };

            const req = client.request(reqOptions, (res) => {
                const chunks = [];
                res.on('data', (chunk) => chunks.push(chunk));
                res.on('end', () => {
                    resolve({
                        statusCode: res.statusCode,
                        headers: res.headers,
                        buffer: Buffer.concat(chunks)
                    });
                });
            });

            req.on('error', (err) => reject(err));

            if (postData) {
                req.write(postData);
            }
            req.end();
        });
    }

    // ==========================================
    // ELEVENLABS API: QUOTA, VOICES, MODELS & PREVIEW
    // ==========================================
    function stopVoicePreview() {
        if (currentPreviewAudio) {
            try {
                currentPreviewAudio.pause();
                currentPreviewAudio.currentTime = 0;
            } catch (e) {}
            currentPreviewAudio = null;
        }
        if (btnPreviewVoice) {
            btnPreviewVoice.textContent = '🔊 Nghe thử';
            btnPreviewVoice.classList.remove('playing');
        }
    }

    function previewSelectedVoice() {
        if (currentPreviewAudio) {
            stopVoicePreview();
            return;
        }

        const voiceId = elevenVoiceIdSelect ? elevenVoiceIdSelect.value : '';
        if (!voiceId) {
            addLog("⚠️ Vui lòng chọn một giọng đọc ElevenLabs trước khi nghe thử!", "warning");
            return;
        }

        let previewUrl = '';
        const meta = elevenVoicesMap.get(voiceId);
        if (meta && meta.preview_url) {
            previewUrl = meta.preview_url;
        } else if (elevenVoiceIdSelect && elevenVoiceIdSelect.selectedOptions && elevenVoiceIdSelect.selectedOptions[0]) {
            previewUrl = elevenVoiceIdSelect.selectedOptions[0].getAttribute('data-preview-url') || '';
        }

        if (!previewUrl) {
            addLog("⚠️ Giọng đọc này không có đường dẫn nghe thử (preview_url).", "warning");
            return;
        }

        try {
            const audio = new Audio(previewUrl);
            currentPreviewAudio = audio;
            if (btnPreviewVoice) {
                btnPreviewVoice.textContent = '⏹️ Dừng';
                btnPreviewVoice.classList.add('playing');
            }
            audio.addEventListener('ended', stopVoicePreview);
            audio.addEventListener('error', () => {
                addLog("❌ Không thể phát audio nghe thử cho giọng đọc này.", "error");
                stopVoicePreview();
            });
            const playPromise = audio.play();
            if (playPromise && typeof playPromise.catch === 'function') {
                playPromise.catch((err) => {
                    addLog(`❌ Lỗi phát nghe thử: ${err.message || err}`, "error");
                    stopVoicePreview();
                });
            }
        } catch (err) {
            addLog(`❌ Không thể khởi tạo trình phát nghe thử: ${err.message}`, "error");
            stopVoicePreview();
        }
    }

    function populateElevenVoicesDropdown(voicesList, preferredVoiceId = '') {
        if (!elevenVoiceIdSelect) return;
        elevenVoicesMap.clear();
        elevenVoiceIdSelect.innerHTML = '';

        const myVoices = [];
        const premadeVoices = [];

        for (const v of voicesList) {
            if (!v || !v.voice_id) continue;
            const cat = String(v.category || '').toLowerCase();
            const entry = {
                voice_id: v.voice_id,
                name: v.name || v.voice_id,
                category: cat,
                preview_url: v.preview_url || '',
                accent: (v.labels && v.labels.accent) ? v.labels.accent : ''
            };
            elevenVoicesMap.set(entry.voice_id, entry);
            if (cat === 'premade') {
                premadeVoices.push(entry);
            } else {
                myVoices.push(entry);
            }
        }

        const buildOption = (v) => {
            const opt = document.createElement('option');
            opt.value = v.voice_id;
            const labelExtra = v.accent ? ` (${v.accent})` : (v.category && v.category !== 'premade' ? ` [${v.category}]` : '');
            opt.textContent = `${v.name}${labelExtra}`;
            if (v.preview_url) opt.setAttribute('data-preview-url', v.preview_url);
            return opt;
        };

        if (myVoices.length > 0) {
            const grpMy = document.createElement('optgroup');
            grpMy.label = `My Voices / Cloned (${myVoices.length})`;
            myVoices.forEach(v => grpMy.appendChild(buildOption(v)));
            elevenVoiceIdSelect.appendChild(grpMy);
        }

        if (premadeVoices.length > 0) {
            const grpPre = document.createElement('optgroup');
            grpPre.label = `Premade (${premadeVoices.length})`;
            premadeVoices.forEach(v => grpPre.appendChild(buildOption(v)));
            elevenVoiceIdSelect.appendChild(grpPre);
        }

        if (myVoices.length === 0 && premadeVoices.length === 0) {
            const opt = document.createElement('option');
            opt.value = '';
            opt.textContent = '-- Không tìm thấy giọng nào --';
            elevenVoiceIdSelect.appendChild(opt);
        }

        const targetId = preferredVoiceId || localStorage.getItem('actionsub_eleven_voice_id') || '';
        if (targetId && elevenVoicesMap.has(targetId)) {
            elevenVoiceIdSelect.value = targetId;
        }

        if (elevenVoiceCountTag) {
            elevenVoiceCountTag.textContent = `${myVoices.length + premadeVoices.length} giọng`;
        }
        syncQuickOverviewBar();
    }

    function getElevenModelPriority(m) {
        const id = String((m && m.model_id) || '').toLowerCase();
        const name = String((m && m.name) || '').toLowerCase();
        if (id === 'eleven_v4' || /\bv4\b/.test(name) || /_v4(?:$|_)/.test(id)) return 1;
        if (id === 'eleven_v3' || /\bv3\b/.test(name) || /_v3(?:$|_)/.test(id)) return 2;
        if (id === 'eleven_multilingual_v2' || name.includes('multilingual v2')) return 3;
        return 99;
    }

    function getDefaultModelDescription(m, priority) {
        if (m && m.description && String(m.description).trim().length > 0) {
            return String(m.description).trim();
        }
        if (priority === 1) return 'Nhanh nhất & Giàu cảm xúc — hỗ trợ 90+ ngôn ngữ.';
        if (priority === 2) return 'Biểu cảm cao, giàu ngữ điệu tự nhiên — hỗ trợ 70+ ngôn ngữ (stability tự làm tròn về 0.0 / 0.5 / 1.0).';
        if (priority === 3) return 'Ổn định nhất, bám sát chất giọng gốc — hỗ trợ 29 ngôn ngữ.';
        return 'Model thế hệ cũ (Legacy) từ tài khoản ElevenLabs.';
    }

    function updateElevenModelDescUI() {
        if (!elevenModelDesc || !elevenModelIdSelect) return;
        const selectedId = elevenModelIdSelect.value || 'eleven_v4';
        const meta = elevenModelsMap.get(selectedId);
        const priority = meta ? meta.priority : getElevenModelPriority({ model_id: selectedId, name: '' });
        const desc = getDefaultModelDescription(meta, priority);
        elevenModelDesc.textContent = desc;
    }

    function populateElevenModelsDropdown(modelsList, preferredModelId = '') {
        if (!elevenModelIdSelect) return;
        const rawList = Array.isArray(modelsList) && modelsList.length > 0 ? modelsList : FALLBACK_ELEVEN_MODELS;
        const currentSelected = preferredModelId || elevenModelIdSelect.value || localStorage.getItem('actionsub_eleven_model_id') || 'eleven_v4';

        elevenModelsMap.clear();
        const recommended = [];
        const legacy = [];
        const seenIds = new Set();

        for (const m of rawList) {
            if (!m || !m.model_id || seenIds.has(m.model_id)) continue;
            seenIds.add(m.model_id);
            const priority = getElevenModelPriority(m);
            const cleanName = (m.name && String(m.name).trim()) ? String(m.name).trim() : m.model_id;
            const entry = {
                model_id: m.model_id,
                name: cleanName,
                description: getDefaultModelDescription(m, priority),
                priority: priority
            };
            elevenModelsMap.set(entry.model_id, entry);
            if (priority <= 3) {
                recommended.push(entry);
            } else {
                legacy.push(entry);
            }
        }

        // Sắp xếp tuyệt đối: 1. Eleven v4 -> 2. Eleven v3 -> 3. Eleven Multilingual v2
        recommended.sort((a, b) => a.priority - b.priority);

        const buildModelOpt = (m) => {
            const opt = document.createElement('option');
            opt.value = m.model_id;
            opt.textContent = `${m.name} [${m.model_id}]`;
            return opt;
        };

        elevenModelIdSelect.innerHTML = '';

        if (recommended.length > 0) {
            const grpRec = document.createElement('optgroup');
            grpRec.label = 'Model khuyên dùng';
            recommended.forEach(m => grpRec.appendChild(buildModelOpt(m)));
            elevenModelIdSelect.appendChild(grpRec);
        }

        if (legacy.length > 0) {
            const grpLeg = document.createElement('optgroup');
            grpLeg.label = 'Model cũ (Legacy)';
            legacy.forEach(m => grpLeg.appendChild(buildModelOpt(m)));
            elevenModelIdSelect.appendChild(grpLeg);
        }

        const allOptions = Array.from(elevenModelIdSelect.options);
        const exactMatch = allOptions.find(o => o.value === currentSelected);
        if (exactMatch) {
            elevenModelIdSelect.value = exactMatch.value;
        } else {
            // Nếu ID lưu trước là alias mặc định (vd: eleven_v4 / eleven_v3) mà API trả ID thật hơi khác, khớp theo cùng tier ưu tiên
            const prefPriority = getElevenModelPriority({ model_id: currentSelected, name: '' });
            const sameTier = recommended.find(m => m.priority === prefPriority);
            if (sameTier) {
                elevenModelIdSelect.value = sameTier.model_id;
            } else if (allOptions.length > 0) {
                elevenModelIdSelect.value = allOptions[0].value;
            }
        }

        updateElevenModelDescUI();
        syncQuickOverviewBar();
    }

    async function syncElevenModelsFromApi(apiKey, silent = true) {
        if (!apiKey) return [];
        const headers = { 'xi-api-key': apiKey, 'Accept': 'application/json' };
        try {
            const modelsRes = await makeHttpRequest('https://api.elevenlabs.io/v1/models', { method: 'GET', headers });
            if (modelsRes.statusCode >= 200 && modelsRes.statusCode < 300) {
                const rawModels = JSON.parse(modelsRes.body);
                const ttsModels = Array.isArray(rawModels)
                    ? rawModels.filter(m => m && m.can_do_text_to_speech === true)
                    : [];
                if (ttsModels.length > 0) {
                    const preferred = elevenModelIdSelect ? elevenModelIdSelect.value : (localStorage.getItem('actionsub_eleven_model_id') || 'eleven_v4');
                    populateElevenModelsDropdown(ttsModels, preferred);
                    try {
                        const compactModels = ttsModels.map(m => ({
                            model_id: m.model_id,
                            name: m.name || m.model_id,
                            description: m.description || ''
                        }));
                        localStorage.setItem('actionsub_eleven_models_cache', JSON.stringify(compactModels));
                    } catch (e) {}
                    if (elevenModelIdSelect && elevenModelIdSelect.value) {
                        localStorage.setItem('actionsub_eleven_model_id', elevenModelIdSelect.value);
                    }
                    return ttsModels;
                }
            }
        } catch (e) {
            if (!silent) addLog(`⚠️ Không thể đồng bộ danh sách model ElevenLabs: ${e.message}`, "warning");
        }
        return [];
    }

    function updateElevenQuotaUI(subData) {
        if (!subData || typeof subData.character_limit !== 'number') return;
        const limit = Number(subData.character_limit) || 0;
        const used = Number(subData.character_count) || 0;
        const remaining = Math.max(0, limit - used);
        const remStr = remaining.toLocaleString('en-US');
        const limStr = limit.toLocaleString('en-US');
        const displayText = `Còn lại: ${remStr} / ${limStr} ký tự`;

        if (elevenQuotaBadge) {
            elevenQuotaBadge.textContent = `Còn lại: ${remStr} ký tự`;
            elevenQuotaBadge.style.display = 'inline-block';
        }
        if (elevenQuotaBar && elevenQuotaText) {
            elevenQuotaText.textContent = displayText;
            elevenQuotaBar.style.display = 'flex';
        }
        if (elevenTierTag) {
            elevenTierTag.textContent = subData.tier ? String(subData.tier) : 'API';
        }
    }

    async function loadElevenLabsData(silent = false) {
        const apiKey = elevenApiKeyInput ? elevenApiKeyInput.value.trim() : '';
        if (!apiKey) {
            if (!silent) {
                addLog("⚠️ Vui lòng nhập ElevenLabs API Key trước khi kiểm tra & tải giọng!", "warning");
                if (elevenApiKeyInput) elevenApiKeyInput.focus();
            }
            return false;
        }

        saveSettings();
        if (btnLoadElevenData) btnLoadElevenData.disabled = true;
        if (elevenFetchSpinner) elevenFetchSpinner.style.display = 'inline-block';
        if (!silent) addLog("🔗 Đang kết nối ElevenLabs API (kiểm tra hạn mức, tải danh sách giọng & models)...", "info");

        const headers = { 'xi-api-key': apiKey, 'Accept': 'application/json' };

        try {
            const [subRes, voicesRes, modelsRes] = await Promise.all([
                makeHttpRequest('https://api.elevenlabs.io/v1/user/subscription', { method: 'GET', headers }),
                makeHttpRequest('https://api.elevenlabs.io/v1/voices', { method: 'GET', headers }),
                makeHttpRequest('https://api.elevenlabs.io/v1/models', { method: 'GET', headers })
            ]);

            if (voicesRes.statusCode === 401 || subRes.statusCode === 401) {
                throw new Error("ElevenLabs API Key không hợp lệ (HTTP 401 Unauthorized).");
            }

            // 1. Subscription / Quota
            let quotaSummary = '';
            if (subRes.statusCode >= 200 && subRes.statusCode < 300) {
                try {
                    const subData = JSON.parse(subRes.body);
                    updateElevenQuotaUI(subData);
                    const remaining = Math.max(0, (subData.character_limit || 0) - (subData.character_count || 0));
                    quotaSummary = `Còn lại: ${remaining.toLocaleString('en-US')} / ${(subData.character_limit || 0).toLocaleString('en-US')} ký tự`;
                } catch (e) {}
            }

            // 2. Voices
            let loadedVoicesCount = 0;
            if (voicesRes.statusCode >= 200 && voicesRes.statusCode < 300) {
                const vData = JSON.parse(voicesRes.body);
                const voices = Array.isArray(vData.voices) ? vData.voices : [];
                loadedVoicesCount = voices.length;
                populateElevenVoicesDropdown(voices, elevenVoiceIdSelect ? elevenVoiceIdSelect.value : '');
                try {
                    const compactCache = voices.map(v => ({
                        voice_id: v.voice_id,
                        name: v.name,
                        category: v.category,
                        preview_url: v.preview_url || '',
                        labels: v.labels ? { accent: v.labels.accent || '' } : {}
                    }));
                    localStorage.setItem('actionsub_eleven_voices_cache', JSON.stringify(compactCache));
                } catch (e) {}
            } else {
                throw new Error(`Không tải được danh sách giọng (HTTP ${voicesRes.statusCode}): ${voicesRes.body.slice(0, 180)}`);
            }

            // 3. Models (filter can_do_text_to_speech === true)
            let loadedModelsCount = 0;
            if (modelsRes.statusCode >= 200 && modelsRes.statusCode < 300) {
                try {
                    const rawModels = JSON.parse(modelsRes.body);
                    const ttsModels = Array.isArray(rawModels)
                        ? rawModels.filter(m => m && m.can_do_text_to_speech === true)
                        : [];
                    if (ttsModels.length > 0) {
                        loadedModelsCount = ttsModels.length;
                        populateElevenModelsDropdown(ttsModels, elevenModelIdSelect ? elevenModelIdSelect.value : '');
                        try {
                            const compactModels = ttsModels.map(m => ({
                                model_id: m.model_id,
                                name: m.name || m.model_id,
                                description: m.description || ''
                            }));
                            localStorage.setItem('actionsub_eleven_models_cache', JSON.stringify(compactModels));
                        } catch (e) {}
                    } else {
                        populateElevenModelsDropdown(FALLBACK_ELEVEN_MODELS);
                    }
                } catch (e) {
                    populateElevenModelsDropdown(FALLBACK_ELEVEN_MODELS);
                }
            } else {
                populateElevenModelsDropdown(FALLBACK_ELEVEN_MODELS);
            }

            saveSettings();
            if (!silent) {
                addLog(`✅ Kết nối ElevenLabs thành công! Đã nạp ${loadedVoicesCount} giọng, ${loadedModelsCount || FALLBACK_ELEVEN_MODELS.length} TTS models${quotaSummary ? ` | ${quotaSummary}` : ''}.`, "success");
            }
            return true;
        } catch (err) {
            if (!silent) {
                addLog(`❌ Lỗi kết nối ElevenLabs: ${err.message}`, "error");
            }
            return false;
        } finally {
            if (btnLoadElevenData) btnLoadElevenData.disabled = false;
            if (elevenFetchSpinner) elevenFetchSpinner.style.display = 'none';
        }
    }

    // ==========================================
    // AUTO-FETCH AVAILABLE MODELS VIA GOOGLE API
    // ==========================================
    async function fetchAvailableModels() {
        const apiKey = apiKeyInput.value.trim();
        if (!apiKey) {
            addLog("Vui lòng nhập Google Gemini API Key trước khi lấy danh sách model!", "warning");
            apiKeyInput.focus();
            return [];
        }

        if (btnFetchModels) btnFetchModels.disabled = true;
        if (fetchSpinner) fetchSpinner.style.display = 'inline-block';
        addLog("Đang truy vấn danh sách model ổn định từ Google AI API...", "info");

        try {
            const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`;
            const res = await makeHttpRequest(url, { method: 'GET' });

            if (res.statusCode < 200 || res.statusCode >= 300) {
                throw new Error(`Google API trả về mã lỗi HTTP ${res.statusCode}: ${res.body}`);
            }

            const data = JSON.parse(res.body);
            if (!data.models || !Array.isArray(data.models)) {
                throw new Error("Dữ liệu model trả về không hợp lệ.");
            }

            const isUsableContentModel = (m) => {
                if (!m || !m.name || !Array.isArray(m.supportedGenerationMethods)) return false;
                if (!m.supportedGenerationMethods.includes('generateContent')) return false;
                const lower = m.name.toLowerCase();
                if (lower.includes('embedding') || lower.includes('aqa') || lower.includes('imagen') ||
                    lower.includes('tts') || lower.includes('image') || lower.includes('audio') ||
                    lower.includes('Auto') || lower.includes('robotics') || lower.includes('computer-use') ||
                    lower.includes('gemma') || lower.includes('learnlm')) {
                    return false;
                }
                return lower.includes('gemini');
            };

            const contentModels = data.models.filter(isUsableContentModel);

            if (contentModels.length === 0) {
                addLog("Đang dùng danh sách model mặc định: gemini-3.8-flash, gemini-3.8-pro.", "info");
                return ['gemini-3.8-flash', 'gemini-3.8-pro'];
            }

            if (modelSuggestions) {
                modelSuggestions.innerHTML = '';
                contentModels.forEach(m => {
                    const cleanName = m.name.replace(/^models\//, '');
                    const opt = document.createElement('option');
                    opt.value = cleanName;
                    opt.textContent = `${cleanName} (${m.displayName || ''})`;
                    modelSuggestions.appendChild(opt);
                });
            }

            if (modelCountBadge) {
                modelCountBadge.textContent = `(${contentModels.length} models)`;
            }

            const cleanNames = contentModels.map(m => m.name.replace(/^models\//, ''));
            addLog(`Đã tải thành công ${contentModels.length} model từ Google!`, "success");

            const currentVal = modelNameInput ? modelNameInput.value.trim() : '';
            if (!currentVal || !cleanNames.includes(currentVal)) {
                const autoPick = cleanNames.find(n => n.includes('3.8-flash')) ||
                                 cleanNames.find(n => n.includes('3.') && n.includes('flash')) ||
                                 cleanNames.find(n => n.includes('flash')) ||
                                 cleanNames[0] ||
                                 'gemini-3.8-flash';
                if (modelNameInput) {
                    modelNameInput.value = autoPick;
                    saveSettings();
                    addLog(`Tự động chọn model chính: ${autoPick}`, "info");
                }
            }

            return cleanNames;
        } catch (err) {
            console.error("Fetch models error:", err);
            addLog(`Lỗi tải danh sách model: ${err.message}`, "error");
            return ['gemini-3.8-flash', 'gemini-3.8-pro'];
        } finally {
            if (btnFetchModels) btnFetchModels.disabled = false;
            if (fetchSpinner) fetchSpinner.style.display = 'none';
        }
    }

    function resolvePrimaryModel(preferredModel) {
        const clean = (preferredModel || 'gemini-3.8-flash').replace(/^models\//, '').trim();
        return clean || 'gemini-3.8-flash';
    }

    /**
     * Lấy danh sách các model ứng viên (Model Fallback Pool) để tự động chuyển đổi
     * sang model khác BẤT KỂ LÝ DO GÌ khiến model hiện tại không hoạt động.
     */
    async function getModelCandidates(apiKey, preferredModel) {
        const primary = resolvePrimaryModel(preferredModel);
        const candidates = [];
        const addUnique = (name) => {
            if (!name) return;
            const clean = name.replace(/^models\//, '').trim();
            if (clean && !candidates.includes(clean)) {
                candidates.push(clean);
            }
        };

        // 1. Ưu tiên model người dùng đang chọn đầu tiên
        addUnique(primary);
        addUnique('gemini-3.8-flash');
        addUnique('gemini-3.8-pro');

        // 2. Truy vấn danh sách model thực tế khả dụng trên API Key từ Google Server
        try {
            const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`;
            const res = await makeHttpRequest(url, { method: 'GET' });
            if (res.statusCode >= 200 && res.statusCode < 300) {
                const data = JSON.parse(res.body);
                if (data && Array.isArray(data.models)) {
                    const usable = data.models
                        .filter(m => {
                            if (!m || !m.name || !Array.isArray(m.supportedGenerationMethods)) return false;
                            if (!m.supportedGenerationMethods.includes('generateContent')) return false;
                            const lower = m.name.toLowerCase();
                            if (lower.includes('embedding') || lower.includes('aqa') || lower.includes('imagen') ||
                                lower.includes('tts') || lower.includes('image') || lower.includes('audio') ||
                                lower.includes('robotics') || lower.includes('computer-use') ||
                                lower.includes('gemma') || lower.includes('learnlm')) {
                                return false;
                            }
                            return lower.includes('gemini');
                        })
                        .map(m => m.name.replace(/^models\//, '').trim());

                    // Sắp xếp ưu tiên: dòng 3.8 -> dòng 3.x -> flash -> pro
                    const tierScore = (name) => {
                        const n = name.toLowerCase();
                        let score = 0;
                        if (n.includes('3.8')) score += 100;
                        else if (n.includes('gemini-3')) score += 80;
                        if (!n.includes('preview') && !n.includes('exp')) score += 20;
                        if (n.includes('flash') && !n.includes('lite')) score += 10;
                        else if (n.includes('pro')) score += 8;
                        return score;
                    };

                    usable.sort((a, b) => tierScore(b) - tierScore(a));
                    usable.forEach(addUnique);
                }
            }
        } catch (e) {
            // Bỏ qua lỗi mạng khi lấy danh sách model phụ, dùng danh sách dự phòng bên dưới
        }

        // 3. Đảm bảo luôn có nhiều model dự phòng trong danh sách nếu truy vấn danh sách trống
        [
            'gemini-3.8-flash',
            'gemini-3.8-pro',
            'gemini-3.1-flash',
            'gemini-3.1-pro',
            'gemini-3.0-flash',
            'gemini-3.0-pro'
        ].forEach(addUnique);

        return candidates;
    }

    /**
     * Đưa model vừa chạy thành công lên đầu danh sách để các phân đoạn sau dùng ngay
     */
    function promoteWorkingModel(modelCandidates, workingModel) {
        if (!Array.isArray(modelCandidates) || !workingModel) return;
        const idx = modelCandidates.indexOf(workingModel);
        if (idx > 0) {
            modelCandidates.splice(idx, 1);
            modelCandidates.unshift(workingModel);
        }
    }

    /**
     * Đẩy model vừa bị lỗi xuống cuối danh sách để các phân đoạn khác không gọi lại ngay
     */
    function demoteFailedModel(modelCandidates, failedModel) {
        if (!Array.isArray(modelCandidates) || modelCandidates.length <= 1 || !failedModel) return;
        const idx = modelCandidates.indexOf(failedModel);
        if (idx !== -1 && idx < modelCandidates.length - 1) {
            modelCandidates.splice(idx, 1);
            modelCandidates.push(failedModel);
        }
    }

    // ==========================================
    // GOOGLE GEMINI RESUMABLE FILE UPLOAD & POLLING
    // ==========================================
    async function uploadVideoToGemini(filePath, apiKey) {
        if (!fs.existsSync(filePath)) {
            throw new Error(`File không tồn tại trên ổ đĩa: ${filePath}`);
        }
        const stats = fs.statSync(filePath);
        if (stats.size < 1024) {
            throw new Error(`File video quá nhỏ hoặc rỗng (${stats.size} bytes). Không thể upload lên Google Server.`);
        }
        const fileSize = stats.size;
        const fileName = path.basename(filePath);

        const initUrl = `https://generativelanguage.googleapis.com/upload/v1beta/files?key=${apiKey}`;
        const metadata = JSON.stringify({
            file: { display_name: fileName }
        });

        const initRes = await makeHttpRequest(initUrl, {
            method: 'POST',
            headers: {
                'X-Goog-Upload-Protocol': 'resumable',
                'X-Goog-Upload-Command': 'start',
                'X-Goog-Upload-Header-Content-Length': String(fileSize),
                'X-Goog-Upload-Header-Content-Type': 'video/mp4',
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(metadata)
            }
        }, metadata);

        if (initRes.statusCode < 200 || initRes.statusCode >= 300) {
            throw new Error(`Khởi tạo upload thất bại (HTTP ${initRes.statusCode}): ${initRes.body}`);
        }

        const uploadUrl = initRes.headers['x-goog-upload-url'];
        if (!uploadUrl) {
            throw new Error("Không nhận được header 'x-goog-upload-url' từ Google File API.");
        }

        const uploadRes = await new Promise((resolve, reject) => {
            const parsedUploadUrl = urlModule.parse(uploadUrl);
            const req = https.request({
                protocol: parsedUploadUrl.protocol,
                hostname: parsedUploadUrl.hostname,
                port: parsedUploadUrl.port || 443,
                path: parsedUploadUrl.path,
                method: 'POST',
                headers: {
                    'Content-Length': String(fileSize),
                    'X-Goog-Upload-Offset': '0',
                    'X-Goog-Upload-Command': 'upload, finalize'
                }
            }, (res) => {
                const chunks = [];
                res.on('data', chunk => chunks.push(chunk));
                res.on('end', () => {
                    resolve({
                        statusCode: res.statusCode,
                        body: Buffer.concat(chunks).toString('utf8')
                    });
                });
            });

            req.on('error', err => reject(err));

            const fileStream = fs.createReadStream(filePath);
            fileStream.pipe(req);
        });

        if (uploadRes.statusCode < 200 || uploadRes.statusCode >= 300) {
            throw new Error(`Upload dữ liệu video thất bại (HTTP ${uploadRes.statusCode}): ${uploadRes.body}`);
        }

        const uploadData = JSON.parse(uploadRes.body);
        if (!uploadData.file || !uploadData.file.name) {
            throw new Error(`Response upload không đúng định dạng: ${uploadRes.body}`);
        }

        return uploadData.file;
    }

    async function waitForFileActive(fileResource, apiKey) {
        const fileResourceName = fileResource.name;
        const checkUrl = `https://generativelanguage.googleapis.com/v1beta/${fileResourceName}?key=${apiKey}`;
        const startTime = Date.now();
        const maxWaitMs = 10 * 60 * 1000;

        while (true) {
            if (Date.now() - startTime > maxWaitMs) {
                throw new Error("Quá thời gian chờ (Timeout) xử lý video trên Google Server.");
            }

            const res = await makeHttpRequest(checkUrl, { method: 'GET' });
            if (res.statusCode < 200 || res.statusCode >= 300) {
                throw new Error(`Lỗi kiểm tra trạng thái file (HTTP ${res.statusCode}): ${res.body}`);
            }

            const fileStatus = JSON.parse(res.body);
            const state = fileStatus.state;

            if (state === "ACTIVE") {
                return fileStatus;
            } else if (state === "FAILED") {
                const errCode = fileStatus.error?.code || 0;
                const errMsg = fileStatus.error?.message || JSON.stringify(fileStatus.error || "File failed");
                const err = new Error(`Gemini Server xử lý video thất bại (Code ${errCode}): ${errMsg}`);
                err.code = errCode;
                throw err;
            } else {
                await sleep(3000);
            }
        }
    }

    async function uploadAndActivateVideo(videoPath, apiKey, fallbackOptions, tempFilesTracker) {
        let currentPath = videoPath;
        let attempt = 0;
        const maxAttempts = 3;

        while (attempt < maxAttempts) {
            attempt++;
            let uploadedFile = null;
            try {
                if (!fs.existsSync(currentPath) || fs.statSync(currentPath).size < 1024) {
                    if (fallbackOptions && fallbackOptions.sourcePath && fs.existsSync(fallbackOptions.sourcePath)) {
                        addLog("⚠️ File phân đoạn tạm không tồn tại trên ổ đĩa, đang tự động trích xuất lại từ video gốc...", "warning");
                        currentPath = await reencodeFallbackVideo(fallbackOptions.sourcePath, fallbackOptions.startSec, fallbackOptions.durationSec, tempFilesTracker);
                    }
                }
                uploadedFile = await uploadVideoToGemini(currentPath, apiKey);
                const activeFile = await waitForFileActive(uploadedFile, apiKey);
                return { activeFile, uploadedFile };
            } catch (err) {
                if (uploadedFile && uploadedFile.name) {
                    deleteGeminiFile(uploadedFile.name, apiKey);
                }

                const errMsg = (err && err.message) ? err.message : String(err);
                const isCode13 = err.code === 13 || errMsg.includes('Code 13');
                const isMissingFile = errMsg.includes('ENOENT') || errMsg.includes('không tồn tại trên ổ đĩa') || !fs.existsSync(currentPath);

                if ((isCode13 || isMissingFile) && attempt < maxAttempts && fallbackOptions && fallbackOptions.sourcePath && fs.existsSync(fallbackOptions.sourcePath)) {
                    addLog(`⚠️ File phân đoạn gặp sự cố (${isCode13 ? 'Code 13' : 'Thiếu file tạm'}). Đang nén lại dự phòng và upload lại (Lần ${attempt + 1}/${maxAttempts})...`, "warning");
                    currentPath = await reencodeFallbackVideo(fallbackOptions.sourcePath, fallbackOptions.startSec, fallbackOptions.durationSec, tempFilesTracker);
                } else if (attempt < maxAttempts) {
                    await sleep(2000);
                } else {
                    throw err;
                }
            }
        }
    }

    // ==========================================
    // BƯỚC 1C: GỬI PHÂN ĐOẠN LÊN GEMINI ĐỌC THẲNG ĐỒNG HỒ TOÀN CỤC (GLOBAL TIMECODE)
    // ==========================================
    async function generateChunkContent(fileUri, apiKey, systemInstruction, language, modelName, chunkStartSec, chunkEndSec, chunkIdx = 0, totalChunks = 1, storyContext = '') {
        const cleanModel = resolvePrimaryModel(modelName);
        const generateUrl = `https://generativelanguage.googleapis.com/v1beta/models/${cleanModel}:generateContent?key=${apiKey}`;
        const safeStartSec = Math.max(0, Number(chunkStartSec) || 0);
        const safeEndSec = Math.max(safeStartSec + 0.5, Number(chunkEndSec) || (safeStartSec + 1.0));
        const chunkDurSec = safeEndSec - safeStartSec;
        const startMMSS = formatSecondsToMMSS(safeStartSec);
        const endMMSS = formatSecondsToMMSS(safeEndSec);
        const startHMS = msToTimeStr(Math.round(safeStartSec * 1000));
        const endHMS = msToTimeStr(Math.round(safeEndSec * 1000));
        const currentPersona = personaModeSelect ? personaModeSelect.value : 'standard';

        const contextInfo = (storyContext && storyContext.trim().length > 0)
            ? `\nChủ đề của video: ${storyContext.trim()}.`
            : '';

        const strictGlobalClockHeader =
`QUY TẮC ĐỌC ĐỒNG HỒ TOÀN CỤC (GLOBAL TIMECODE — BẮT BUỘC TUYỆT ĐỐI):
1. Đoạn video này thuộc khung giờ từ ${startMMSS} đến ${endMMSS} của video gốc (từ giây ${Math.round(safeStartSec)} đến giây ${Math.round(safeEndSec)}, tương ứng SRT từ ${startHMS} đến ${endHMS}).
2. Góc trên bên trái màn hình có hộp đồng hồ màu vàng hiển thị chính xác thời gian thực (HH:MM:SS). Hãy ĐỌC TRỰC TIẾP giờ trên hộp đồng hồ màu vàng đó làm mốc start và end cho từng hành động (tính theo giây toàn cục của video, từ ${Math.round(safeStartSec)} đến ${Math.round(safeEndSec)} — ghi chuẩn SRT HH:MM:SS,mmm --> HH:MM:SS,mmm, ví dụ đồng hồ vàng hiện 00:01:15 thì ghi 00:01:15,000).
3. Ghi mốc start ngay khoảnh khắc vật thể/hành động MỚI BẮT ĐẦU xuất hiện trên khung hình (KHÔNG ghi mốc lúc hành động đã làm xong).
4. TUYỆT ĐỐI KHÔNG reset đồng hồ về 00:00:00 đối với các phân đoạn sau, và KHÔNG tạo bất kỳ mốc nào ngoài khoảng [${startHMS} → ${endHMS}].`;

        const chunkPositionInfo = `\n${strictGlobalClockHeader}\nĐây là Phân đoạn ${chunkIdx + 1}/${totalChunks} của video.${contextInfo}
Hãy quan sát trung thực toàn bộ các hành động, vật thể mới xuất hiện, thao tác tay và dụng cụ diễn ra trên khung hình từ ${startMMSS} đến ${endMMSS} và tạo phụ đề .srt chuẩn xác với mốc thời gian đọc trực tiếp từ hộp đồng hồ màu vàng góc trên trái.`;

        let effectiveSystemInstruction = systemInstruction;
        if (currentPersona === 'us_senior_diy' && !effectiveSystemInstruction.includes('ROLE & TARGET AUDIENCE:')) {
            effectiveSystemInstruction = `${US_SENIOR_DIY_SYSTEM_PROMPT}\n\n${effectiveSystemInstruction}`;
        }

        const targetLangDisplay = (currentPersona === 'us_senior_diy' && language.toLowerCase() === 'english')
            ? 'American English (US Workshop & Craftsman style)'
            : language;

        const userPromptText =
`${strictGlobalClockHeader}

Watch all physical actions, newly appearing objects, tool operations, and practical steps in this clip covering global video range ${startMMSS} to ${endMMSS} (${chunkDurSec.toFixed(1)}s, SRT range ${startHMS} to ${endHMS}).
Read the yellow HH:MM:SS Global Timecode box in the top-left corner directly for every start and end timestamp, marking 'start' at the exact moment each object or action FIRST appears on screen (not after it finishes).
Generate an accurate SubRip (.srt) subtitle file in ${targetLangDisplay}.
Output ONLY the raw .srt content without any markdown code blocks.`;

        const requestBody = JSON.stringify({
            system_instruction: {
                parts: [
                    { text: effectiveSystemInstruction + chunkPositionInfo }
                ]
            },
            contents: [
                {
                    role: "user",
                    parts: [
                        {
                            file_data: {
                                mime_type: "video/mp4",
                                file_uri: fileUri
                            }
                        },
                        {
                            text: userPromptText
                        }
                    ]
                }
            ],
            generationConfig: {
                temperature: 0.2,
                maxOutputTokens: 8192
            }
        });

        const res = await makeHttpRequest(generateUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(requestBody)
            }
        }, requestBody);

        if (res.statusCode === 503 || res.statusCode === 429) {
            throw new Error(`HTTP ${res.statusCode}: Model ${cleanModel} đang quá tải (${res.body})`);
        }

        if (res.statusCode < 200 || res.statusCode >= 300) {
            throw new Error(`Gọi Gemini API thất bại (HTTP ${res.statusCode}): ${res.body}`);
        }

        const data = JSON.parse(res.body);
        if (!data.candidates || data.candidates.length === 0) {
            throw new Error("Gemini không trả về kết quả phụ đề nào.");
        }

        const candidate = data.candidates[0];
        if (candidate.finishReason === "SAFETY") {
            throw new Error("Nội dung video bị bộ lọc an toàn của Google từ chối.");
        }

        const rawText = extractCandidateText(candidate);
        if (!rawText || rawText.trim().length === 0) {
            throw new Error("Không nhận được nội dung text phụ đề từ Gemini.");
        }

        return sanitizeSrtContent(rawText);
    }

    function extractCandidateText(candidate) {
        const parts = candidate?.content?.parts;
        if (!Array.isArray(parts) || parts.length === 0) return '';
        const nonThoughtParts = parts.filter(p => !p.thought && typeof p.text === 'string' && p.text.trim().length > 0);
        if (nonThoughtParts.length > 0) {
            return nonThoughtParts.map(p => p.text).join('\n');
        }
        return parts.map(p => p.text || '').join('\n');
    }

    /**
     * Gọi Gemini cho từng phân đoạn: Tự động chuyển sang các model khác trong danh sách
     * BẤT KỂ LÝ DO GÌ khiến model hiện tại không hoạt động (404, 400, 403, 429, 500, 503, rỗng, lỗi mạng...)
     */
    async function generateChunkWithRetry(fileUri, apiKey, systemInstruction, language, modelCandidatesInput, chunkStartSec, chunkEndSec, chunkIdx, totalChunks, storyContext = '') {
        const candidates = Array.isArray(modelCandidatesInput) && modelCandidatesInput.length > 0
            ? modelCandidatesInput
            : [resolvePrimaryModel(modelCandidatesInput)];

        const maxAttempts = Math.max(4, candidates.length);
        const triedModelsInThisChunk = new Set();
        let lastError = null;

        for (let attempt = 0; attempt < maxAttempts; attempt++) {
            // Chọn model đầu tiên trong danh sách chưa bị lỗi ở phân đoạn này (nếu đã thử hết thì xoay vòng)
            let currentModel = candidates.find(m => !triedModelsInThisChunk.has(m));
            if (!currentModel) {
                currentModel = candidates[attempt % candidates.length];
            }
            triedModelsInThisChunk.add(currentModel);

            try {
                if (attempt === 0) {
                    ProgressTracker.updateChunk(chunkIdx, 'running', '', {
                        model: currentModel,
                        statusText: `Đang quét với ${currentModel}`
                    });
                } else {
                    ProgressTracker.updateChunk(chunkIdx, 'retrying', `Thử ${attempt + 1}`, {
                        model: currentModel,
                        statusText: `Đang thử lại lần ${attempt + 1} với ${currentModel}`
                    });
                }
                addLog(`[Phân đoạn ${chunkIdx + 1}/${totalChunks}] Đang phân tích hành động với model "${currentModel}" (Lần ${attempt + 1}/${maxAttempts})...`, "info");
                const resultSrt = await generateChunkContent(
                    fileUri, apiKey, systemInstruction, language, currentModel, chunkStartSec, chunkEndSec, chunkIdx, totalChunks, storyContext
                );
                // Đưa model hoạt động tốt lên đầu danh sách để các phân đoạn khác dùng ngay
                promoteWorkingModel(candidates, currentModel);
                return resultSrt;
            } catch (err) {
                lastError = err;
                const errMsg = (err && err.message) ? err.message : String(err);

                // Đẩy model vừa gặp sự cố xuống cuối danh sách
                demoteFailedModel(candidates, currentModel);

                if (attempt < maxAttempts - 1) {
                    const nextModel = candidates.find(m => !triedModelsInThisChunk.has(m)) || candidates[(attempt + 1) % candidates.length];
                    const waitSec = 2;
                    ProgressTracker.updateChunk(chunkIdx, 'retrying', `Thử ${attempt + 2}`, {
                        model: nextModel,
                        statusText: `Lỗi ${currentModel}, chuyển sang ${nextModel}`
                    });
                    addLog(`⚠️ [Phân đoạn ${chunkIdx + 1}/${totalChunks}] Model "${currentModel}" không hoạt động (${errMsg.substring(0, 140)}). Tự động chuyển sang model "${nextModel}" sau ${waitSec}s...`, "warning");
                    await sleep(waitSec * 1000);
                }
            }
        }

        throw lastError || new Error(`Phân đoạn ${chunkIdx + 1} thất bại sau khi thử ${maxAttempts} model.`);
    }

    // ==========================================
    // BƯỚC 2: BIÊN TẬP MẠCH TRUYỆN LIỀN MẠCH - KHOÁ CỨNG TIMESTAMP (STORYLINE UNIFIER)
    // ==========================================
    function parseSrtBlocksStrict(srtText) {
        const blocks = (srtText || '').trim().split(/\r?\n\r?\n/);
        const parsed = [];
        for (const block of blocks) {
            const lines = block.trim().split(/\r?\n/);
            if (lines.length >= 2) {
                let tcLineIdx = -1;
                for (let i = 0; i < lines.length; i++) {
                    if (lines[i].includes('-->')) {
                        tcLineIdx = i;
                        break;
                    }
                }
                if (tcLineIdx !== -1) {
                    const timecode = lines[tcLineIdx].trim();
                    const text = lines.slice(tcLineIdx + 1).join('\r\n').trim();
                    if (text.length > 0) {
                        parsed.push({
                            index: parsed.length + 1,
                            timecode: timecode,
                            text: text
                        });
                    }
                }
            }
        }
        return parsed;
    }

    function countWords(text) {
        const clean = String(text || '').replace(/\r?\n/g, ' ').trim();
        if (!clean) return 0;
        return clean.split(/\s+/).filter(Boolean).length;
    }

    function getMinCueDurationSec(text) {
        const wc = countWords(text);
        if (wc > 6) {
            return Math.max(2.5, wc / 2.6);
        }
        return 2.5;
    }

    /**
     * Phân tích một mốc timestamp đơn lẻ từ AI (hỗ trợ cả A:B:C,mmm / A:B:C và M:S,mmm / M:S).
     * Trả về { isThreePart, a, b, c, ms, hmsSec, mmssSec } hoặc null.
     */
    function parseFlexibleTimestampToken(tokenStr) {
        const clean = String(tokenStr || '').trim();
        const m3 = clean.match(/^(\d{1,3}):(\d{1,2}):(\d{1,2})(?:[,.](\d{1,3}))?$/);
        if (m3) {
            const a = parseInt(m3[1], 10) || 0;
            const b = parseInt(m3[2], 10) || 0;
            const c = parseInt(m3[3], 10) || 0;
            const msRaw = m3[4] ? m3[4].padEnd(3, '0').slice(0, 3) : '000';
            const ms = parseInt(msRaw, 10) || 0;
            return {
                isThreePart: true,
                a, b, c, ms,
                hmsSec: a * 3600 + b * 60 + c + ms / 1000,
                mmssSec: a * 60 + b + ms / 1000
            };
        }
        const m2 = clean.match(/^(\d{1,3}):(\d{1,2})(?:[,.](\d{1,3}))?$/);
        if (m2) {
            const a = parseInt(m2[1], 10) || 0;
            const b = parseInt(m2[2], 10) || 0;
            const msRaw = m2[3] ? m2[3].padEnd(3, '0').slice(0, 3) : '000';
            const ms = parseInt(msRaw, 10) || 0;
            const val = a * 60 + b + ms / 1000;
            return {
                isThreePart: false,
                a, b, c: 0, ms,
                hmsSec: val,
                mmssSec: val
            };
        }
        return null;
    }

    /**
     * Bảo vệ mốc gốc (Strict Anchor Preservation):
     * - Giữ nguyên 100% startSec thật do Bước 1 đọc từ đồng hồ vàng cho từng câu.
     * - KHÔNG co giãn ratio, KHÔNG trải đều hàng loạt, KHÔNG đẩy dây chuyền các câu đúng phía sau.
     * - Chỉ kẹp riêng câu ngoại lai vượt maxTotalDurationSec về maxTotalDurationSec - 0.2 và cắt ngắn endSec của câu trước nếu chạm vào startSec câu sau.
     */
    function sanitizeAndInterpolateTimestamps(segments, maxTotalDurationSec = 0) {
        if (!Array.isArray(segments) || segments.length === 0) return [];

        const tcRegex = /(\d{1,3}:\d{2}(?::\d{2})?(?:[,.]\d{1,3})?)\s*-->\s*(\d{1,3}:\d{2}(?::\d{2})?(?:[,.]\d{1,3})?)/;
        const DEFAULT_CUE_SEC = 3.0;
        let clampedOutliers = 0;

        // Bước 1: Parse giữ nguyên startSec/endSec gốc & lưu lại visualAction từ Bước 1
        const items = segments.map((seg, idx) => {
            const cleanText = (seg.text || '').replace(/\r?\n/g, ' ').trim();
            const visualAction = (seg.visualAction || cleanText).replace(/\r?\n/g, ' ').trim();
            let startSec = (typeof seg.startSec === 'number' && !isNaN(seg.startSec)) ? seg.startSec : null;
            let endSec = (typeof seg.endSec === 'number' && !isNaN(seg.endSec)) ? seg.endSec : null;

            if (startSec === null || endSec === null) {
                const tcStr = seg.timecode || seg.time || '';
                const m = tcStr.match(tcRegex);
                if (m) {
                    const sTok = parseFlexibleTimestampToken(m[1]);
                    const eTok = parseFlexibleTimestampToken(m[2]);
                    startSec = sTok ? sTok.hmsSec : (idx * DEFAULT_CUE_SEC);
                    endSec = eTok ? eTok.hmsSec : (startSec + DEFAULT_CUE_SEC);
                } else {
                    startSec = idx * DEFAULT_CUE_SEC;
                    endSec = startSec + DEFAULT_CUE_SEC;
                }
            }

            startSec = Math.max(0, startSec);
            if (endSec <= startSec + 0.2) {
                endSec = startSec + DEFAULT_CUE_SEC;
            }

            return {
                ...seg,
                id: idx + 1,
                startSec: startSec,
                endSec: endSec,
                text: cleanText,
                visualAction: visualAction
            };
        });

        // Bước 2: Bảo vệ mốc gốc (Strict Anchor Preservation) — chỉ sửa cục bộ nếu 1 câu bị nhảy ngược hoặc vượt trần
        for (let k = 0; k < items.length; k++) {
            const cur = items[k];

            if (maxTotalDurationSec > 0) {
                const safeCeilingStart = Math.max(0, maxTotalDurationSec - 0.2);
                if (cur.startSec > safeCeilingStart) {
                    cur.startSec = safeCeilingStart;
                    cur.endSec = maxTotalDurationSec;
                    clampedOutliers++;
                } else if (cur.endSec > maxTotalDurationSec) {
                    cur.endSec = maxTotalDurationSec;
                }
            }

            if (k > 0) {
                const prev = items[k - 1];
                if (cur.startSec <= prev.startSec) {
                    // Chỉ nhích nhẹ riêng câu bị trùng/nhảy ngược mà không đẩy dây chuyền câu khác
                    cur.startSec = prev.startSec + 0.5;
                    if (maxTotalDurationSec > 0 && cur.startSec > maxTotalDurationSec - 0.2) {
                        cur.startSec = Math.max(0, maxTotalDurationSec - 0.2);
                    }
                }
                if (prev.endSec > cur.startSec) {
                    // Cắt gọn đuôi câu trước để KHÔNG BAO GIỜ xê dịch startSec gốc của câu sau
                    prev.endSec = Math.max(prev.startSec + 0.2, cur.startSec - 0.05);
                }
            }

            if (cur.endSec <= cur.startSec + 0.2) {
                cur.endSec = (maxTotalDurationSec > 0)
                    ? Math.min(maxTotalDurationSec, cur.startSec + 1.5)
                    : (cur.startSec + 1.5);
                if (cur.endSec <= cur.startSec) {
                    cur.endSec = cur.startSec + 0.2;
                }
            }
        }

        const finalized = items.map((it, idx) => {
            const startMs = Math.max(0, Math.round(it.startSec * 1000));
            const endMs = Math.max(startMs + 200, Math.round(it.endSec * 1000));
            const tc = `${msToTimeStr(startMs)} --> ${msToTimeStr(endMs)}`;
            return {
                id: idx + 1,
                startSec: startMs / 1000,
                endSec: endMs / 1000,
                time: tc,
                timecode: tc,
                text: it.text,
                visualAction: it.visualAction
            };
        });

        if (clampedOutliers > 0) {
            addLog(`🛡️ Đã kẹp cục bộ ${clampedOutliers} mốc ngoại lai vượt trần Sequence (giữ nguyên 100% startSec gốc của các câu đúng).`, "warning");
        }

        return finalized;
    }

    // ==========================================
    // BỘ XOAY GÓC KỂ CHUYỆN NGẪU NHIÊN CHO BƯỚC 2 (DYNAMIC STORY ANGLE ROTATOR)
    // ==========================================
    const STORY_ANGLES = [
        {
            id: 'proven_shop_secret',
            name: 'The Proven Shop Secret (Bí quyết nhà nghề đã kiểm chứng)',
            directive: 'Speak with the quiet, rock-steady confidence of a seasoned craftsman sharing a little-known shop secret you have relied on for years—a proven trick that fixes an annoying headache cleanly and permanently in no time.'
        },
        {
            id: 'practical_problem_solver',
            name: 'The Practical Problem-Solver (Thực tế & Tiết kiệm)',
            directive: 'Get straight to solving the problem for good using a few everyday items already on hand. You know for a fact this simple setup saves dozens of dollars and outperforms overpriced store-bought gadgets.'
        },
        {
            id: 'easy_on_the_hands_master',
            name: 'The Easy-On-The-Hands Master (Nhẹ nhàng & Chuẩn xác)',
            directive: 'Confidently demonstrate a smart, proven method that goes easy on your hands and wrists, cuts out wasted effort, and delivers cleaner accuracy than fighting it freehand.'
        },
        {
            id: 'calm_weekend_craftsman',
            name: 'The Calm Weekend Craftsman (Điềm đạm & Thư thái)',
            directive: 'Keep your pace unhurried, steady, and grounded—sharing a neat, tidy, thoroughly proven solution for a relaxed weekend afternoon in the workshop, without any hype or doubt.'
        },
        {
            id: 'clever_salvage_pro',
            name: 'The Clever Salvage Pro (Tận dụng phế liệu thông minh)',
            directive: 'Enthusiastically show how a few scraps most folks would toss out can, with the right proven trick, solve a tough workshop problem cleanly and completely.'
        }
    ];

    function pickNextStoryAngle() {
        let lastAngleId = '';
        try {
            lastAngleId = localStorage.getItem('actionsub_last_story_angle') || '';
        } catch (e) {}

        const eligible = STORY_ANGLES.filter(a => a.id !== lastAngleId);
        const pool = eligible.length > 0 ? eligible : STORY_ANGLES;
        const picked = pool[Math.floor(Math.random() * pool.length)];

        try {
            localStorage.setItem('actionsub_last_story_angle', picked.id);
        } catch (e) {}

        return picked;
    }

    /**
     * BƯỚC 2 (Storyline Unifier):
     * - Chuẩn hoá & nội suy toàn bộ timestamp qua sanitizeAndInterpolateTimestamps(segments)
     *   để đảm bảo 100% tăng dần tuyệt đối (start[i] >= end[i-1]).
     * - Tự động xoay góc kể chuyện ngẫu nhiên (STORY_ANGLES) tránh lặp lại lần chạy trước.
     * - Áp dụng Anti-Cliché Blacklist, tâm thế người thợ tự tin nắm chắc bí quyết và temperature: 0.9 / topP: 0.95.
     * - Ghép phần "text" đã biên tập vào đúng "time" đã chuẩn hoá theo từng "id" (khoá cứng 100% ID & timestamp).
     */
    async function unifyAndRefineStoryline(rawSrt, personaMode, storyContext, language, apiKey, modelCandidatesInput = ['gemini-3.8-flash'], maxTotalDurationSec = 0) {
        if (!rawSrt || !rawSrt.trim()) {
            throw new Error("Dữ liệu phụ đề từ Bước 1 rỗng, không thể biên tập ở Bước 2.");
        }

        const originalCues = parseSrtBlocksStrict(rawSrt);
        if (originalCues.length === 0) {
            throw new Error("Không tìm thấy câu phụ đề hợp lệ nào từ Bước 1 để biên tập.");
        }

        // Chuẩn hoá nhẹ với Strict Anchor Preservation (giữ nguyên 100% startSec gốc từ Bước 1)
        const sourceItems = sanitizeAndInterpolateTimestamps(originalCues, maxTotalDurationSec);

        // Giữ kèm trường mô tả hành động gốc từ Bước 1 (visual_action) & mốc giờ cho từng id để khóa neo Hình - Tiếng 1-1
        const payloadForAI = sourceItems.map(item => ({
            id: item.id,
            time: formatSecondsToMMSS(item.startSec),
            visual_action: item.visualAction,
            text: item.text
        }));

        const candidates = Array.isArray(modelCandidatesInput) && modelCandidatesInput.length > 0
            ? modelCandidatesInput
            : [resolvePrimaryModel(modelCandidatesInput)];

        const selectedAngle = pickNextStoryAngle();
        addLog(`🔗 BƯỚC 2 (Storyline Unifier): Đang biên tập nối mạch truyện cho ${sourceItems.length} câu phụ đề (Khoá cứng 100% Timestamp đã chuẩn hoá)...`, "step");
        addLog(`🎭 Góc kể chuyện ngẫu nhiên (Story Angle): ${selectedAngle.name}`, "info");

        const totalItems = sourceItems.length;
        const clampId = (val) => Math.max(1, Math.min(totalItems, val));
        const introEndId = Math.max(1, Math.round(totalItems * 0.2));
        const bodyStartId = Math.min(totalItems, introEndId + 1);
        const bodyEndId = Math.max(bodyStartId, Math.round(totalItems * 0.85));
        const outroStartId = Math.min(totalItems, bodyEndId + 1);
        const midStartId = Math.max(1, Math.round(totalItems * 0.15));
        const midEndId = Math.max(midStartId, Math.round(totalItems * 0.75));
        const finalClimaxStartId = Math.max(1, totalItems - 2);

        // Mốc ID phân bổ tự nhiên cho 4 nhóm tương tác (Mandatory Engagement Blueprint)
        const lifeQ1StartId = clampId(Math.max(3, Math.round(totalItems * 0.12)));
        const lifeQ1EndId = clampId(Math.max(lifeQ1StartId, Math.round(totalItems * 0.35)));
        const likeStartId = clampId(Math.max(3, Math.round(totalItems * 0.25)));
        const likeEndId = clampId(Math.max(likeStartId, Math.round(totalItems * 0.40)));
        const lifeQ2StartId = clampId(Math.max(lifeQ1EndId, Math.round(totalItems * 0.45)));
        const lifeQ2EndId = clampId(Math.max(lifeQ2StartId, Math.round(totalItems * 0.65)));
        const opinionStartId = clampId(Math.max(3, Math.round(totalItems * 0.65)));
        const opinionEndId = clampId(Math.max(opinionStartId, Math.round(totalItems * 0.80)));
        const subMidStartId = clampId(Math.max(3, Math.round(totalItems * 0.55)));
        const subMidEndId = clampId(Math.max(subMidStartId, Math.round(totalItems * 0.85)));
        const finalTwoStartId = clampId(totalItems - 1);
        const isLongVideo = totalItems > 30;
        const engagementQuotaEn = isLongVideo
            ? `6 to 8 natural engagement touchpoints`
            : `3 to 5 natural engagement touchpoints (scaled proportionally for this ${totalItems}-cue video while still covering all 4 categories)`;
        const engagementQuotaVi = isLongVideo
            ? `BẮT BUỘC từ 6 đến 8 điểm tương tác`
            : `BẮT BUỘC từ 3 đến 5 điểm tương tác (co giãn hợp lý cho video ngắn ${totalItems} câu nhưng vẫn đủ cả 4 nhóm)`;

        const topicNote = (storyContext && storyContext.trim().length > 0)
            ? `Chủ đề / Cốt truyện chính của video (chỉ dùng để hiểu bối cảnh, TUYỆT ĐỐI KHÔNG nói toạc tên món đồ hay kết quả ở câu đầu): "${storyContext.trim()}".`
            : `Chủ đề chính của video: Tự đọc lướt toàn bộ mảng câu từ đầu đến cuối để nắm trình tự thật của cả video trước khi viết.`;

        // Khóa cứng ngôn ngữ đầu ra chính ("text") là 100% Tiếng Anh Mỹ 65+ cho Voice ElevenLabs & Premiere SRT,
        // đồng thời sinh kèm trường "vi" chứa bản dịch tiếng Việt tự nhiên để người dùng duyệt nhanh trong Tab 2.
        const targetLangNote = '100% Natural Spoken American English ONLY for "text" (Authentic 65+ US workshop craftsman talking casually to camera) + Natural Vietnamese reference translation for "vi"';

        const step2SystemInstruction =
`You are Step 2: Storyline Unifier & Authentic US Workshop Narrator (Male, 65+) for the channel "Creative Inventions".
Before rewriting ANY line, scan the ENTIRE chronological list from id 1 to the last id so you understand the full real sequence of the video.
MANDATORY LANGUAGE LOCK:
- The primary field "text" MUST ALWAYS be written in 100% natural spoken American English (used directly for ElevenLabs English Voiceover and Premiere Pro SRT subtitles — NEVER put Vietnamese in "text").
- Alongside every "text", you MUST also include a field "vi" containing a natural, accurate Vietnamese translation of that exact English sentence, strictly for the editor's reference during script review.
Your assigned Story Angle for THIS video ONLY is:
- Angle: ${selectedAngle.name}
- Mood & Approach: ${selectedAngle.directive}

Core Mindset — Confident Master Craftsman (ZERO Self-Doubt):
- You are a seasoned craftsman who KNOWS 100% FOR A FACT that this proven shop trick works brilliantly. You are NOT experimenting, guessing, or hoping it works.
- NEVER use self-doubting or trial-and-error phrasing such as: "maybe we can", "I'm going to try", "see if this actually works", "see if it has any merit", "see if this holds water", "see if it makes sense", "see if it delivers", "experiment", or "crazy idea".
- Write like the genuine spoken words of a real 65+ American craftsman chatting casually with an old friend in his garage—plain, grounded, unscripted, never like a textbook manual, infomercial host, or hyper YouTuber.
- You MUST obey the Strict Anti-Cliché, Anti-Clickbait & Greeting Blacklist (NEVER saying "neighbor", "Well, hello there neighbor", "Morning, neighbor", "Smash that like button", "Destroy the subscribe button", "Don't forget to like, comment, and subscribe", "Hit the notification bell", or "Let's get into it"), eliminate 90-second chunk seams, bridge phases naturally, and keep 100% of the original JSON item count and "id" numbers locked.

MANDATORY MECHANISM 0 — STRICT VISUAL ANCHOR LOCK (1-TO-1 PICTURE-TO-VOICE LOCK BY ID — HIGHEST PRIORITY):
- Every input item carries a "visual_action" field describing what is physically shown on screen at that exact "id" and "time".
- Whenever an "id" introduces a distinct object, ingredient, tool, or key physical operation in "visual_action" (e.g., slicing a lemon, sprinkling baking soda, installing a nut, turning on a grinder, testing a cut, applying glue...), the spoken line for THAT EXACT "id" MUST talk about that exact object or action.
- ABSOLUTELY FORBIDDEN: NEVER delay, shift, or push the content of an "id" down to "id + 1" or "id + 2" to make room for small talk or an engagement question!
- Banter, stories, viewer questions, and Like/Subscribe invitations may ONLY be placed in "id"s whose "visual_action" is a repetitive continuation, routine/secondary motion, or waiting scene (wiping hands, tightening the next bolt, waiting for a soak, setting a part down...) — NEVER overwrite or push back an "id" that has a new visual action!

MANDATORY MECHANISM 1 — SLOT REPLACEMENT RULE (ONLY on Secondary/Repetitive Visual Slots):
- Scan every Step 1 cue's "visual_action". ONLY when an "id" shows an obvious routine/repetitive/waiting scene (putting on gloves, wiping with a rag, flipping the workpiece, tightening a second bolt/screw, setting an item on the bench, waiting for a solution to soak, blowing off dust, clamping, etc.) — and NOT a new object or distinct step — replace that secondary slot with:
  1. Everyday, relatable small talk for a 65+ American man (tidying up the garage, the wife complaining about grease on his hands, weekend weather and getting out in the yard, how old steel tools used to last forever compared to today's plastic junk, the quiet satisfaction of fixing something with your own two hands...).
  2. Relatable viewer questions and warm Like / Comment / Subscribe invitations from the Engagement Blueprint below.
- Keep technical/instructional narration at AT MOST 40% of the whole video (60%+ MUST be warm banter, shop reflections, curiosity, and viewer engagement) while keeping 100% of the original cue count and IDs locked.

MANDATORY MECHANISM 2 — MANDATORY ENGAGEMENT BLUEPRINT (${engagementQuotaEn}, spread evenly start-to-finish, NEVER bunched at the end):
1. 2–3 Relatable Life/Shop Questions (spread around early-mid id ${lifeQ1StartId}–${lifeQ1EndId} and mid-late id ${lifeQ2StartId}–${lifeQ2EndId}): everyday prompts viewers want to answer in the comments (hoarding old hardware/tools in the garage, dealing with similar rust or dull blades, what state or town they're watching from, or their own home trick for this job).
2. 1 Warm Mid-Video Like Prompt (placed around 25%–40%, id ${likeStartId}–${likeEndId}): woven naturally right when a smart trick or cleaning/build step visibly pays off (e.g., if this money-saving tip makes sense or they share the same respect for good steel, tap that thumbs-up to support this little shop).
3. 1 Craftsman Opinion Prompt (placed around 65%–80%, id ${opinionStartId}–${opinionEndId}): light, friendly shop debate inviting viewers to share their own approach or suggest what tool/project they'd like to see restored next.
4. 1–2 Warm Subscribe Invitations (1 light touch around id ${subMidStartId}–${subMidEndId} if natural, and/or a warm, clear invitation in the last 2 cues id ${finalTwoStartId}–${totalItems}): invite them to subscribe like inviting a friend to stop back by the shop next week with "Creative Inventions".

MANDATORY MECHANISM 3 — AUTHENTIC 65+ US ENGAGEMENT TONE (ZERO Industrial YouTuber Clichés):
- STRICTLY BANNED engagement clichés: "Smash that like button", "Destroy the subscribe button", "Don't forget to like, comment, and subscribe", "Hit the notification bell", "Let's get into it".
- Every Like / Comment / Subscribe cue MUST sound calm, polite, and sincere—like an older craftsman talking to a friend (e.g., natural phrasing in the spirit of "tap that thumbs-up", "hit subscribe to pull up a chair next week", "drop a note below", "tell me in the comments"). Invent fresh, original phrasing for every video; NEVER repeat canned templates word-for-word.

Mandatory Opening, Closing & Mid-Video Craft:
- Opening Formula (Cue #1 & Cue #2 — id = 1, 2):
  1. Start with a warm, natural, varied greeting (NEVER passive rambling, NEVER side-track grumbling before getting to the point, and NEVER "neighbor" or cliché YouTube intros).
  2. Hit the exact pain point/problem shown on screen right away and make a confident, plain-spoken promise that today you will show a simple trick that solves this problem for good, once and for all.
  3. Keep the exact mechanism/jig name secret in Cues #1–#2 to build curiosity.
- Final Cues (id = ${finalTwoStartId} to ${totalItems}): End with a warm, unhurried craftsman sign-off (including a warm Subscribe invitation if not already covered, thanking viewers for stopping by, wishing them a good day in the shop/at home, and seeing them next time) kept concise to fit original timestamps.
- Channel Name "Creative Inventions": Weave the exact name "Creative Inventions" organically into Cue #1 and/or the Final Cues (if omitted in Cue #1, it MUST appear smoothly in the closing sign-off).
- Confident Delayed Reveal (especially id ${midStartId} to id ${midEndId}): You KNOW 100% why every piece is there and that it works—when an unusual component first appears in the first half, drop a knowing, casual tease and save the brief explanation until it is assembled and put to work in the second half.`;

        const unifierPrompt =
`Bạn nhận được một mảng JSON gồm ${totalItems} câu phụ đề thô từ Bước 1 (đánh số "id" cố định từ 1 đến ${totalItems}) ghi nhận các hành động theo đúng trình tự thời gian từ đầu đến cuối video.
${topicNote}
Ngôn ngữ đầu ra bắt buộc cho trường "text": ${targetLangNote}.

===================================================================
1. GÓC KỂ CHUYỆN & TÂM THẾ NGƯỜI THỢ TỰ TIN CHO VIDEO NÀY (STORY ANGLE)
===================================================================
- Phong cách bắt buộc: ${selectedAngle.name}
- Tâm trạng & cách tiếp cận: ${selectedAngle.directive}
- TÂM THẾ BẮT BUỘC (XÓA BỎ 100% SỰ TỰ NGHI NGỜ): Người dẫn là một bác thợ lành nghề ĐÃ KIỂM CHỨNG và BIẾT CHẮC 100% mẹo này giải quyết triệt để vấn đề. Tuyệt đối không bao giờ tỏ ra nửa tin nửa ngờ, thử nghiệm may rủi hay hoài nghi hiệu quả công cụ của chính mình.
- Hãy giữ xuyên suốt tâm trạng và góc nhìn tự tin này từ câu mở đầu cho tới câu kết để video có màu sắc riêng biệt, tuyệt đối không dập khuôn theo các video khác.

===================================================================
2. STRICT BLACKLIST (DANH SÁCH CẤM TUYỆT ĐỐI - KHÔNG ĐƯỢC DÙNG)
===================================================================
- CẤM TUYỆT ĐỐI các cụm từ câu view trẻ trâu / YouTuber công nghiệp (không dùng dưới bất kỳ biến thể nào):
  "Smash that like button", "Destroy the subscribe button", "Don't forget to like, comment, and subscribe", "Hit the notification bell", "Let's get into it".
- CẤM TUYỆT ĐỐI các cụm từ tự nghi ngờ / thử nghiệm may rủi (không dùng dưới bất kỳ biến thể nào):
  "maybe we can", "I'm going to try", "see if this actually works", "see if it has any merit", "see if this holds water", "see if it makes sense", "see if it delivers", "experiment", "crazy idea".
- CẤM TUYỆT ĐỐI các lời chào lặp và câu sáo rỗng YouTube công nghiệp sau (không dùng dưới bất kỳ biến thể nào):
  "neighbor", "Well, hello there neighbor", "Morning, neighbor", "Hey guys, welcome back to my channel", "Welcome back to my channel", "Morning fellas", "grab a coffee", "drawer full of", "lying around", "old-timer", "pure magic", "garage magic", "rock-solid", "razor-sharp", "world of headache", "heap of headaches", "Be honest in the comments", "Bet you wouldn't guess".
- Đa dạng hóa lời chào tự nhiên theo từng video (tuyệt đối không lặp từ "neighbor"). Hạn chế tối đa gọi "fellas" hoặc "boys": cả video chỉ được dùng tối đa 1 đến 2 lần (hoặc không cần dùng). Ưu tiên xưng hô tự nhiên bằng "I", "you", "we", "folks".
- CẤM LẠM DỤNG DẤU GẠCH NGANG DÀI ("—"): Cả bài chỉ được dùng tối đa 3 đến 4 lần dấu "—". Hãy thay bằng dấu chấm (.), dấu phẩy (,) và ngắt thành các câu ngắn tự nhiên.

===================================================================
3. STRICT VISUAL ANCHOR LOCK (KHÓA CỨNG HÌNH - TIẾNG 1-1 THEO TỪNG ID — ƯU TIÊN SỐ 1)
===================================================================
- Mỗi phần tử JSON đầu vào có sẵn trường "visual_action" mô tả chính xác vật thể/hành động đang diễn ra trên khung hình tại đúng "id" và "time" đó.
- **LUẬT KHÓA NEO BẮT BUỘC:**
  + Khi một "id" có vật thể hoặc thao tác đặc trưng mới xuất hiện (ví dụ: cắt chanh, rắc baking soda, lắp đai ốc, bật máy mài, test cắt...), lời thoại của ĐÚNG "id" đó **BẮT BUỘC phải nói về đúng vật thể/thao tác đó** — **TUYỆT ĐỐI CẤM đẩy nội dung của "id" này tụt sang "id + 1" hoặc "id + 2"** để nhường chỗ cho câu hỏi tương tác hay chuyện phiếm!
  + Các câu chuyện phiếm / câu hỏi bình luận / kêu gọi Like-Subscribe CHỈ được phép đặt vào những "id" có "visual_action" là thao tác lặp lại hoặc cảnh phụ/chờ (đeo găng tay, lau tay, lau khăn, siết ốc tiếp theo, đặt đồ xuống bàn, đợi ngâm...), tuyệt đối không ghi đè hoặc đẩy lùi các "id" có hành động mới!
- **CƠ CHẾ CHIẾM DỤNG CẢNH PHỤ (CHỈ ÁP DỤNG TRÊN CÁC ID CẢNH PHỤ/LẶP LẠI):**
  + Với các "id" có "visual_action" là thao tác lặp lại/cảnh chờ hiển nhiên, thay thế bằng:
    * Chuyện phiếm đời thường gần gũi với đàn ông Mỹ 65+: chuyện dọn gara, chuyện vợ phàn nàn tay dính dầu mỡ, chuyện thời tiết cuối tuần ra vườn, chuyện đồ nghề thép ngày xưa bền gấp mấy lần đồ nhựa bây giờ, niềm vui lặng lẽ khi tự tay sửa được đồ cũ...
    * Các câu hỏi giao lưu đời thường và lời kêu gọi tương tác (Like / Comment / Subscribe) theo đúng Định mức ở Mục 4 bên dưới.
  + Giữ cân bằng tự nhiên giữa phần bám sát đúng hành động kỹ thuật ở các "id" hành động mới và chuyện phiếm/tương tác ở các "id" cảnh phụ/chờ, vẫn khóa cứng 100% số lượng câu (${totalItems} câu) và mốc thời gian gốc.

===================================================================
4. ĐỊNH MỨC TƯƠNG TÁC & KÉO KÊNH BẮT BUỘC (MANDATORY ENGAGEMENT BLUEPRINT)
===================================================================
- Trong video này (${totalItems} câu sub), AI **${engagementQuotaVi}**, rải đều tự nhiên từ đầu đến cuối theo đúng 4 nhóm sau (**TUYỆT ĐỐI KHÔNG gộp dồn tất cả vào cuối video**):
  1) **2–3 Câu hỏi đời thường gợi Bình luận (Relatable Life/Shop Questions — rải ở khoảng phút 1–3 [id ${lifeQ1StartId}–${lifeQ1EndId}] và phút 4–6 [id ${lifeQ2StartId}–${lifeQ2EndId}]):**
     + Hỏi những chuyện gần gũi ai cũng muốn trả lời ngay dưới bình luận: thói quen giữ đồ cũ/ốc vít dư trong gara, đã từng gặp tình huống rỉ sét/cùn lưỡi tương tự chưa, đang xem từ bang hay thành phố nào, hoặc ở nhà họ thường dùng mẹo gì cho việc này.
  2) **1 Lời kêu gọi Bấm LIKE thật tự nhiên (Warm Mid-Video Like Prompt — đặt ở khoảng 25%–40% video [id ${likeStartId}–${likeEndId}]):**
     + Lồng khéo ngay vào khoảnh khắc một mẹo hay hoặc cảnh làm sạch/chế đồ vừa phát huy tác dụng rõ rệt (ví dụ theo tinh thần: nếu thấy mẹo tiết kiệm này hợp lý hoặc cùng quan điểm thích giữ gìn đồ thép tốt, bấm nhẹ nút thích để ủng hộ xưởng nhỏ này).
  3) **1 Câu hỏi gợi tranh luận nhẹ / chia sẻ kinh nghiệm (Craftsman Opinion Prompt — đặt ở khoảng 65%–80% video [id ${opinionStartId}–${opinionEndId}]):**
     + Mời khán giả để lại bình luận góp ý cách làm của riêng họ (ví dụ: họ thích mài/làm kiểu này hay có bí quyết riêng nào hay hơn không, hoặc muốn xem xưởng phục hồi món đồ nào tiếp theo).
  4) **1–2 Lời mời ĐĂNG KÝ KÊNH ấm áp (Warm Subscribe Invitation — 1 lần nhẹ ở giữa/gần cuối [id ${subMidStartId}–${subMidEndId}] nếu hợp mạch, VÀ/HOẶC chốt dứt khoát ấm áp ở 2 câu cuối [id ${finalTwoStartId}–${totalItems}]):**
     + Mời họ bấm Subscribe như mời một người bạn ghé lại xưởng tuần sau cùng "Creative Inventions" (ấm áp, chân tình, mộc mạc).
- **LUẬT VĂN PHONG KÉO TƯƠNG TÁC CHUẨN GU MỸ 65+ (CHỐNG MÙI YOUTUBER CÔNG NGHIỆP):**
  + Mọi lời kêu gọi Like / Comment / Subscribe phải viết theo giọng **điềm đạm, lịch sự, chân thành của một bác thợ lớn tuổi** (dùng các sắc thái tự nhiên như "tap that thumbs-up", "hit subscribe to pull up a chair next week", "drop a note below", "tell me in the comments").
  + **TỰ SÁNG TẠO cách diễn đạt mới cho từng video**, tuyệt đối không lặp lại nguyên xi một mẫu câu giữa các video khác nhau.

===================================================================
5. CÔNG THỨC MỞ ĐẦU (CÂU 1 & 2), CÂU CHÀO KẾT & TÊN KÊNH "Creative Inventions"
===================================================================
- Câu 1 & Câu 2 (id = 1, 2 — Confident Problem-Solver Opening):
  + CẤM mở đầu kiểu thụ động/kể lể ("hôm nay tôi sẽ thử làm một thứ gì đó...") hoặc lan man càu nhàu chuyện bên lề trước khi vào vấn đề.
  + BẮT BUỘC đi theo cấu trúc:
    (a) Lời chào gần gũi, đời thường, đa dạng ở mỗi video (không dùng "neighbor", không chào kiểu YouTube công nghiệp; có thể lồng mượt tên kênh "Creative Inventions" ở Câu 1 hoặc để dành lồng ở 2 câu cuối).
    (b) Chạm thẳng ngay vào nỗi đau/vấn đề thực tế đang hiện trên hình (dao cùn, mũi khoan trượt, đường cắt lệch, rỉ sét...).
    (c) Lời hứa chắc chắn, tự tin: hôm nay sẽ chỉ cho mọi người một mẹo đơn giản giúp giải quyết triệt để vấn đề này một lần và mãi mãi (diễn đạt đa dạng bằng ngôn ngữ đời thường tự nhiên ở mỗi video, không copy-paste một câu mẫu cứng).
  + Vẫn giữ luật KHÔNG nói toạc tên cơ chế/đồ gá ở 2 câu đầu để giữ trọn sự tò mò (hứa hẹn kết quả triệt để, giấu cách làm cụ thể).
- 2 Câu cuối cùng (id = ${finalTwoStartId} đến ${totalItems} — Warm Closing Sign-off & Subscribe):
  + BẮT BUỘC có lời chào tạm biệt ấm áp, bình dị đúng chất người thợ Mỹ ngoài 65 tuổi (kèm lời mời đăng ký kênh thân tình, cảm ơn đã đồng hành, chúc một ngày vui vẻ ngoài xưởng/nhà, hẹn gặp lại lần sau).
  + Nếu Câu 1 chưa nhắc tên kênh thì BẮT BUỘC lồng tên "Creative Inventions" thật mượt vào phần chào kết thúc này (có thể nhắc ở 1 trong 2 vị trí hoặc cả 2 nếu hoàn toàn tự nhiên, không gượng gạo).
  + Giữ độ dài câu gọn gàng, súc tích để vừa khít khung thời gian gốc.

===================================================================
6. VĂN NÓI CHÂN THỰC & LUẬT GIẤU BÀI TỰ TIN KHÚC GIỮA (15% - 75%, id ${midStartId} ➔ id ${midEndId})
===================================================================
- Viết như lời nói miệng thật của một người thợ Mỹ ngoài 65 tuổi đang đứng làm việc và trò chuyện tự tin trước máy quay: mộc mạc, gần gũi, đời thường, không phô trương, không giọng quảng cáo.
- Tránh lặp lại cấu trúc khô khan [Động từ mệnh lệnh] + [giải thích]. Xen kẽ tự nhiên giữa lời tự sự ngôi thứ nhất và các câu nhận xét đời thường ngắn (4-7 từ), tổng thể trung bình 8-15 từ/câu, dễ đọc cho người lớn tuổi.
- LUẬT "GIỮ BÍ MẬT CƠ CHẾ ĐẾN PHÚT CHÓT" (Confident Delayed Reveal):
  + NGUYÊN TẮC GIẤU BÀI TỰ TIN: Người dẫn BIẾT CHẮC 100% mẹo này cực kỳ hiệu quả, chỉ đang cố tình giữ bí mật cơ chế để khán giả tự bất ngờ khi mọi mảnh ghép khớp lại — tuyệt đối không tỏ ra bối rối, ngập ngừng hay hoài nghi sản phẩm của chính mình.
  + Khi một linh kiện lạ (bánh xe, băng keo, ống đồng, miếng gỗ vát...) lần đầu xuất hiện ở nửa đầu video, TUYỆT ĐỐI KHÔNG giải thích ngay công dụng kỹ thuật của nó. Chỉ úp mở nhẹ nhàng đầy tự tin kiểu "cứ để đó rồi lát nữa mọi người sẽ thấy nó khớp vào đâu", để dành lời giải thích ngắn gọn cho tới khoảnh khắc lắp vào chạy thực tế ở nửa sau video.

===================================================================
7. ĐỒNG BỘ TOÀN CỤC, XÓA KHỚP NỐI CHUNK 90 GIÂY & CẦU NỐI GIAI ĐOẠN
===================================================================
- Đọc lướt toàn bộ ${totalItems} câu trước khi viết để hiểu trình tự thật của video (đầu video id 1 ➔ ${introEndId}, phần thân id ${bodyStartId} ➔ ${bodyEndId}, phần cuối id ${outroStartId} ➔ ${totalItems}).
- Xóa lặp ở ranh giới chunk 90 giây: Nếu 2 câu liên tiếp trùng thao tác do cắt phân đoạn, câu sau tuyệt đối không bắt đầu lại hay giới thiệu lại vật liệu đó — chuyển thành lời tiếp nối, chuyện phiếm ngắn hoặc câu hỏi giao lưu.
- Cầu nối chuyển cảnh (Phase-to-Phase Bridging): Khi video chuyển sang giai đoạn/bộ phận mới, câu đầu của giai đoạn mới phải giải thích tự nhiên mối liên hệ với phần vừa làm xong, để mọi thao tác phục vụ DUY NHẤT một mục tiêu chung.
- Giữ cao trào đến cuối: Tuyệt đối không tuyên bố đã xong hay bắt đầu trình diễn thành quả ở giữa chừng khi phía sau vẫn còn thao tác. Chỉ đẩy cao trào chứng minh hiệu quả thực tế ở đúng 2-3 câu cuối (từ id ${finalClimaxStartId} đến id ${totalItems}).

===================================================================
8. QUY TẮC KỸ THUẬT BẮT BUỘC (KHÓA CỨNG ID, TIMESTAMP & SCHEMA SONG NGỮ EN/VI)
===================================================================
1. KHOÁ CỨNG 100% SỐ LƯỢNG CÂU VÀ MÃ "id": Nhận mảng đầu vào có ${totalItems} câu thì BẮT BUỘC trả ra đúng ${totalItems} câu với "id" giữ nguyên tuyệt đối từ 1 đến ${totalItems} (không xóa câu, không gộp câu, không bỏ sót bất kỳ id nào).
2. CÁC CÂU LIÊN TIẾP CÙNG MỘT THAO TÁC DÀI: Không lặp lại mô tả thao tác đó — dùng các slot tiếp nối để chèn chuyện phiếm gara, câu hỏi gợi bình luận hoặc dẫn tự nhiên sang bước tiếp theo.
3. KHÓA CỨNG NGÔN NGỮ:
   - Trường "text": BẮT BUỘC 100% Tiếng Anh (Natural Spoken American English, giọng bác thợ Mỹ 65+), dùng trực tiếp để sinh Voice ElevenLabs và chèn SRT Timeline. TUYỆT ĐỐI KHÔNG chèn tiếng Việt vào trường "text".
   - Trường "vi": Bản dịch Tiếng Việt tự nhiên, sát nghĩa tương ứng với câu "text" đó, CHỈ dùng để hiển thị tham khảo khi duyệt.
4. ĐỊNH DẠNG ĐẦU RA: Chỉ trả về duy nhất mảng JSON hợp lệ theo cấu trúc:
\`[{"id": 1, "text": "English script sentence...", "vi": "Bản dịch tiếng Việt tương ứng..."}, {"id": 2, "text": "...", "vi": "..."}]\`.

MẢNG JSON ĐẦU VÀO (${totalItems} PHẦN TỬ):
${JSON.stringify(payloadForAI, null, 2)}`;

        const maxAttempts = Math.max(4, candidates.length);
        const triedModelsInStep2 = new Set();
        let lastError = null;

        for (let attempt = 0; attempt < maxAttempts; attempt++) {
            let currentModel = candidates.find(m => !triedModelsInStep2.has(m));
            if (!currentModel) {
                currentModel = candidates[attempt % candidates.length];
            }
            triedModelsInStep2.add(currentModel);

            const generateUrl = `https://generativelanguage.googleapis.com/v1beta/models/${currentModel}:generateContent?key=${apiKey}`;

            const requestBody = JSON.stringify({
                system_instruction: {
                    parts: [
                        {
                            text: step2SystemInstruction
                        }
                    ]
                },
                contents: [
                    {
                        role: "user",
                        parts: [
                            { text: unifierPrompt }
                        ]
                    }
                ],
                generationConfig: {
                    temperature: 0.9,
                    topP: 0.95,
                    maxOutputTokens: 16384,
                    responseMimeType: "application/json"
                }
            });

            try {
                addLog(`🧠 [Bước 2 - Lần ${attempt + 1}/${maxAttempts}] Đang gửi ${sourceItems.length} câu lên model "${currentModel}" (EN Voice/SRT + VI tham khảo)...`, "info");
                const res = await makeHttpRequest(generateUrl, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Content-Length': Buffer.byteLength(requestBody)
                    }
                }, requestBody);

                if (res.statusCode < 200 || res.statusCode >= 300) {
                    throw new Error(`HTTP ${res.statusCode}: ${res.body}`);
                }

                const data = JSON.parse(res.body);
                const candidate = data.candidates?.[0];
                const rawText = extractCandidateText(candidate);
                if (!rawText || !rawText.trim()) {
                    throw new Error("API Bước 2 trả về nội dung rỗng.");
                }

                const rewrittenArray = parseJsonArrayFromAI(rawText);
                if (!Array.isArray(rewrittenArray) || rewrittenArray.length === 0) {
                    throw new Error("Không phân tích được mảng JSON hợp lệ từ kết quả Bước 2.");
                }

                const rewrittenTextMap = new Map();
                const rewrittenViMap = new Map();
                for (const entry of rewrittenArray) {
                    if (entry && entry.id !== undefined && typeof entry.text === 'string' && entry.text.trim().length > 0) {
                        const entryId = Number(entry.id);
                        rewrittenTextMap.set(entryId, entry.text.replace(/\r?\n/g, ' ').trim());
                        if (typeof entry.vi === 'string' && entry.vi.trim().length > 0) {
                            rewrittenViMap.set(entryId, entry.vi.replace(/\r?\n/g, ' ').trim());
                        }
                    }
                }

                if (rewrittenTextMap.size === 0) {
                    throw new Error("Mảng JSON từ Bước 2 không chứa nội dung text hợp lệ.");
                }

                promoteWorkingModel(candidates, currentModel);

                // Ghép phần "text" tiếng Anh vào đúng "time" gốc theo từng "id" & giữ nguyên visualAction từ Bước 1
                const structuredSegments = sourceItems.map((origItem) => {
                    const refinedEnText = rewrittenTextMap.get(origItem.id) || origItem.text;
                    const refViText = rewrittenViMap.get(origItem.id) || '';
                    return {
                        id: origItem.id,
                        startSec: origItem.startSec,
                        endSec: origItem.endSec,
                        timecode: origItem.time,
                        visualAction: origItem.visualAction || origItem.text,
                        text: refinedEnText,
                        viText: refViText
                    };
                });

                const finalBlocks = structuredSegments.map((seg) => `${seg.id}\r\n${seg.timecode}\r\n${seg.text}`);

                return {
                    srt: finalBlocks.join('\r\n\r\n') + '\r\n\r\n',
                    segments: structuredSegments
                };
            } catch (err) {
                lastError = err;
                const errMsg = (err && err.message) ? err.message : String(err);
                demoteFailedModel(candidates, currentModel);

                if (attempt < maxAttempts - 1) {
                    const nextModel = candidates.find(m => !triedModelsInStep2.has(m)) || candidates[(attempt + 1) % candidates.length];
                    const waitSec = 2;
                    addLog(`⚠️ [Bước 2] Model "${currentModel}" không hoạt động (${errMsg.substring(0, 140)}). Tự động chuyển sang model "${nextModel}" sau ${waitSec}s...`, "warning");
                    await sleep(waitSec * 1000);
                }
            }
        }

        throw new Error(`Bước 2 (Storyline Unifier) thất bại sau khi thử ${maxAttempts} model: ${lastError ? lastError.message : 'Lỗi không xác định'}`);
    }

    function parseJsonArrayFromAI(rawText) {
        let cleaned = (rawText || '').trim();
        const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
        if (fenced && fenced[1]) {
            cleaned = fenced[1].trim();
        }
        const firstBracket = cleaned.indexOf('[');
        const lastBracket = cleaned.lastIndexOf(']');
        if (firstBracket !== -1 && lastBracket !== -1 && lastBracket > firstBracket) {
            cleaned = cleaned.substring(firstBracket, lastBracket + 1);
        }
        return JSON.parse(cleaned);
    }

    function sanitizeSrtContent(content) {
        let text = (content || '').trim();
        const fencedMatch = text.match(/```(?:srt)?\s*([\s\S]*?)```/i);
        if (fencedMatch && fencedMatch[1] && fencedMatch[1].includes('-->')) {
            text = fencedMatch[1].trim();
        } else {
            text = text.replace(/^```(?:srt)?[\r\n]*/i, '');
            text = text.replace(/[\r\n]*```$/i, '');
            text = text.trim();
        }

        const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
        let firstTimecodeIdx = -1;
        for (let i = 0; i < lines.length; i++) {
            if (/\d{1,3}:\d{2}(?::\d{2})?(?:[,.]\d{1,3})?\s*-->\s*\d{1,3}:\d{2}(?::\d{2})?(?:[,.]\d{1,3})?/.test(lines[i])) {
                firstTimecodeIdx = i;
                break;
            }
        }
        if (firstTimecodeIdx > 0) {
            const prevLine = lines[firstTimecodeIdx - 1].trim();
            const startIdx = /^\d+$/.test(prevLine) ? (firstTimecodeIdx - 1) : firstTimecodeIdx;
            text = lines.slice(startIdx).join('\n');
        } else {
            text = lines.join('\n');
        }

        text = text.trim().replace(/\n/g, '\r\n');
        if (!text.endsWith('\r\n\r\n')) {
            text += '\r\n\r\n';
        }
        return text;
    }

    // ==========================================
    // SRT TIMECODE SHIFTING & MERGING
    // ==========================================
    function parseTimeToMs(timeStr) {
        const parts = timeStr.trim().split(/[:,.]/);
        if (parts.length < 4) return 0;
        const h = parseInt(parts[0], 10);
        const m = parseInt(parts[1], 10);
        const s = parseInt(parts[2], 10);
        const ms = parseInt(parts[3], 10);
        return (h * 3600 + m * 60 + s) * 1000 + ms;
    }

    function msToTimeStr(totalMs) {
        if (totalMs < 0) totalMs = 0;
        const h = Math.floor(totalMs / 3600000);
        const m = Math.floor((totalMs % 3600000) / 60000);
        const s = Math.floor((totalMs % 60000) / 1000);
        const ms = totalMs % 1000;
        return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
    }

    function shiftSrtTimecodes(srtText, offsetSeconds) {
        if (!offsetSeconds || Math.abs(offsetSeconds) < 0.0005) return srtText;
        const offsetMs = Math.round(offsetSeconds * 1000);
        const timecodeRegex = /(\d{2}:\d{2}:\d{2}[,. ]\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}[,. ]\d{3})/g;

        return srtText.replace(timecodeRegex, (_match, startStr, endStr) => {
            const origStartMs = parseTimeToMs(startStr);
            const origEndMs = parseTimeToMs(endStr);
            const durMs = Math.max(500, origEndMs - origStartMs);
            const newStartMs = Math.max(0, origStartMs + offsetMs);
            const newEndMs = Math.max(newStartMs + durMs, origEndMs + offsetMs);
            return `${msToTimeStr(newStartMs)} --> ${msToTimeStr(newEndMs)}`;
        });
    }

    function mergeSrtChunks(srtChunks) {
        let globalIndex = 1;
        const combinedBlocks = [];

        for (const chunkSrt of srtChunks) {
            if (!chunkSrt || !chunkSrt.trim()) continue;
            const blocks = chunkSrt.trim().split(/\r?\n\r?\n/);
            for (const block of blocks) {
                const lines = block.trim().split(/\r?\n/);
                if (lines.length >= 2) {
                    let timecodeIndex = -1;
                    for (let l = 0; l < lines.length; l++) {
                        if (lines[l].includes('-->')) {
                            timecodeIndex = l;
                            break;
                        }
                    }
                    if (timecodeIndex !== -1) {
                        const timecode = lines[timecodeIndex];
                        const text = lines.slice(timecodeIndex + 1).join('\r\n');
                        if (text.trim().length > 0) {
                            combinedBlocks.push(`${globalIndex}\r\n${timecode}\r\n${text}`);
                            globalIndex++;
                        }
                    }
                }
            }
        }

        return combinedBlocks.join('\r\n\r\n') + '\r\n\r\n';
    }

    // ==========================================
    // SUBTITLE FORMATTING & WORD-WRAP (SEQUENTIAL SPLIT - 100% WORD ORDER PRESERVED)
    // ==========================================
    function wrapSubtitleTwoLines(text, maxChars = 42) {
        const cleanText = (text || '').replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim();
        const limit = (maxChars && maxChars > 0) ? maxChars : 42;
        if (cleanText.length <= limit) {
            return cleanText;
        }

        const words = cleanText.split(/\s+/);
        if (words.length <= 1) {
            return cleanText;
        }

        let midIndex = Math.max(1, Math.floor(words.length / 2));
        let bestDiff = Infinity;

        for (let i = 1; i < words.length; i++) {
            const firstHalfLen = words.slice(0, i).join(' ').length;
            const secondHalfLen = words.slice(i).join(' ').length;
            const diff = Math.abs(firstHalfLen - secondHalfLen);
            if (diff < bestDiff) {
                bestDiff = diff;
                midIndex = i;
            }
        }

        return words.slice(0, midIndex).join(' ') + '\n' + words.slice(midIndex).join(' ');
    }

    function formatSubtitleText(srtContent, maxChars = 42, colorTag = '') {
        const blocks = srtContent.trim().split(/\r?\n\r?\n/);
        const formattedBlocks = [];

        for (const block of blocks) {
            const lines = block.trim().split(/\r?\n/);
            if (lines.length >= 3) {
                const index = lines[0];
                const timecode = lines[1];
                let text = lines.slice(2).join(' ').trim();

                text = text.replace(/<\/?[^>]+(>|$)/g, "");
                text = wrapSubtitleTwoLines(text, maxChars).replace(/\r?\n/g, '\r\n');

                if (colorTag && colorTag.length > 0) {
                    const subLines = text.split(/\r?\n/);
                    text = subLines.map(l => `<font color="${colorTag}">${l}</font>`).join('\r\n');
                }

                formattedBlocks.push(`${index}\r\n${timecode}\r\n${text}`);
            } else {
                formattedBlocks.push(block);
            }
        }

        return formattedBlocks.join('\r\n\r\n') + '\r\n\r\n';
    }

    // ==========================================
    // GENERATE FINAL CUT PRO XML (XMEML) FOR GRAPHIC TRACK
    // ==========================================
    function parseSrtToCues(srt) {
        const cues = [];
        const blocks = (srt || '').trim().split(/\r?\n\r?\n/);

        for (const b of blocks) {
            const lines = b.trim().split(/\r?\n/);
            if (lines.length >= 2) {
                let tcLineIdx = -1;
                for (let i = 0; i < lines.length; i++) {
                    if (lines[i].includes('-->')) {
                        tcLineIdx = i;
                        break;
                    }
                }
                if (tcLineIdx !== -1) {
                    const timeMatch = lines[tcLineIdx].match(/(\d{2}):(\d{2}):(\d{2})[,.](\d{3})\s*-->\s*(\d{2}):(\d{2}):(\d{2})[,.](\d{3})/);
                    if (timeMatch) {
                        const startSec = parseInt(timeMatch[1]) * 3600 + parseInt(timeMatch[2]) * 60 + parseInt(timeMatch[3]) + parseInt(timeMatch[4]) / 1000;
                        const endSec = parseInt(timeMatch[5]) * 3600 + parseInt(timeMatch[6]) * 60 + parseInt(timeMatch[7]) + parseInt(timeMatch[8]) / 1000;
                        const rawText = lines.slice(tcLineIdx + 1).join('\n').replace(/<\/?[^>]+(>|$)/g, "").trim();

                        if (rawText.length > 0) {
                            cues.push({
                                index: cues.length + 1,
                                startSec,
                                endSec,
                                text: rawText
                            });
                        }
                    }
                }
            }
        }
        return cues;
    }

    function generateStyledXMLFromSRT(finalSrtContent, styleOptions, seqSettings, timestamp = Date.now()) {
        const cues = parseSrtToCues(finalSrtContent);
        const timebase = seqSettings.timebase || 30;
        const isNtsc = (Math.abs((seqSettings.fps || 30) - 29.97) < 0.1 || Math.abs((seqSettings.fps || 30) - 23.976) < 0.1) ? 'TRUE' : 'FALSE';
        const width = seqSettings.width || 1920;
        const height = seqSettings.height || 1080;
        const totalDurationSec = cues.length > 0 ? cues[cues.length - 1].endSec : 0;
        const totalFrames = Math.max(1, Math.round(totalDurationSec * timebase));
        const uniqueSeqName = `ActionSub_Graphic_Track_${timestamp}`;

        const textColor = hexToRgb(styleOptions.color || '#FFFFFF');
        const vertPos = (((styleOptions.posY || 85) - 50) / 50).toFixed(3);

        let clipItemsXml = '';

        for (const c of cues) {
            const startFrame = Math.round(c.startSec * timebase);
            const endFrame = Math.round(c.endSec * timebase);
            const durFrames = Math.max(1, endFrame - startFrame);
            const cleanTitle = c.text.replace(/\r?\n/g, ' ').replace(/[<>&"']/g, '');

            clipItemsXml += `
            <clipitem id="clipitem-${timestamp}-${c.index}">
              <name>${escapeXml(cleanTitle)}</name>
              <duration>${durFrames}</duration>
              <rate><timebase>${timebase}</timebase><ntsc>${isNtsc}</ntsc></rate>
              <start>${startFrame}</start>
              <end>${endFrame}</end>
              <in>0</in>
              <out>${durFrames}</out>
              <effect>
                <name>Basic Title</name>
                <effectid>Text</effectid>
                <effecttype>generator</effecttype>
                <mediatype>video</mediatype>
                <parameter>
                  <parameterid>str</parameterid>
                  <name>Text</name>
                  <value>${escapeXml(c.text)}</value>
                </parameter>
                <parameter>
                  <parameterid>font</parameterid>
                  <name>Font</name>
                  <value>${escapeXml(styleOptions.font || 'Arial-BoldMT')}</value>
                </parameter>
                <parameter>
                  <parameterid>size</parameterid>
                  <name>Size</name>
                  <value>${styleOptions.size || 65}</value>
                </parameter>
                <parameter>
                  <parameterid>style</parameterid>
                  <name>Style</name>
                  <value>Bold</value>
                </parameter>
                <parameter>
                  <parameterid>align</parameterid>
                  <name>Alignment</name>
                  <value>Center</value>
                </parameter>
                <parameter>
                  <parameterid>color</parameterid>
                  <name>Color</name>
                  <value>
                    <alpha>255</alpha>
                    <red>${textColor.r}</red>
                    <green>${textColor.g}</green>
                    <blue>${textColor.b}</blue>
                  </value>
                </parameter>
                <parameter>
                  <parameterid>origin</parameterid>
                  <name>Origin</name>
                  <value>
                    <horiz>0</horiz>
                    <vert>${vertPos}</vert>
                  </value>
                </parameter>
              </effect>
            </clipitem>`;
        }

        return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE xmeml>
<xmeml version="4">
  <sequence id="sequence-action-sub-${timestamp}">
    <name>${uniqueSeqName}</name>
    <duration>${totalFrames}</duration>
    <rate>
      <timebase>${timebase}</timebase>
      <ntsc>${isNtsc}</ntsc>
    </rate>
    <media>
      <video>
        <format>
          <samplecharacteristics>
            <rate>
              <timebase>${timebase}</timebase>
              <ntsc>${isNtsc}</ntsc>
            </rate>
            <width>${width}</width>
            <height>${height}</height>
            <anamorphic>FALSE</anamorphic>
            <pixelaspectratio>square</pixelaspectratio>
          </samplecharacteristics>
        </format>
        <track>
          ${clipItemsXml}
        </track>
      </video>
    </media>
  </sequence>
</xmeml>`;
    }

    // ==========================================
    // CLEANUP GOOGLE SERVER FILE
    // ==========================================
    async function deleteGeminiFile(fileName, apiKey) {
        try {
            const deleteUrl = `https://generativelanguage.googleapis.com/v1beta/${fileName}?key=${apiKey}`;
            await makeHttpRequest(deleteUrl, { method: 'DELETE' });
        } catch (e) {
            console.warn("Could not delete file from Google:", e);
        }
    }

    /**
     * Xử lý mốc trả về thông minh (Chống nhầm local/global) + Bảo vệ mốc gốc (Strict Anchor Preservation):
     * - Nếu Gemini đọc đúng đồng hồ vàng toàn cục -> mốc trả về nằm trong [chunkStartSec - 2, chunkEndSec + 2] -> giữ nguyên, KHÔNG cộng chunkStartSec.
     * - Chỉ khi chunkIndex > 0 và TOÀN BỘ mốc đều nhỏ hơn chunkLen/chunkDur + 3 (và bắt đầu trước chunkStartSec - 2) -> cộng đúng chunkStartSec = chunkIndex * chunkLenSec.
     * - TUYỆT ĐỐI KHÔNG co giãn ratio hay trải đều toàn chunk theo số từ!
     * - Nếu có 1 câu bị lỗi ngoại lai vượt chunkEndSec -> chỉ kẹp riêng câu đó về chunkEndSec - 0.2.
     */
    function normalizeChunkGlobalTimecodes(chunkSrt, chunkStartSec, chunkEndSec, chunkLenSec = 90, chunkIndex = 0) {
        const cues = parseSrtBlocksStrict(chunkSrt);
        if (cues.length === 0) return chunkSrt;

        const tcRegex = /(\d{1,3}:\d{2}(?::\d{2})?(?:[,.]\d{1,3})?)\s*-->\s*(\d{1,3}:\d{2}(?::\d{2})?(?:[,.]\d{1,3})?)/;
        const safeStart = Math.max(0, Number(chunkStartSec) || 0);
        const safeEnd = Math.max(safeStart + 1.0, Number(chunkEndSec) || (safeStart + chunkLenSec));
        const chunkDurSec = safeEnd - safeStart;
        const localLimit = Math.max(chunkLenSec, chunkDurSec) + 3;
        const outlierCeilingStart = Math.max(safeStart, safeEnd - 0.2);

        const parsedTokens = cues.map((c) => {
            const m = c.timecode.match(tcRegex);
            const sTok = m ? parseFlexibleTimestampToken(m[1]) : null;
            const eTok = m ? parseFlexibleTimestampToken(m[2]) : null;
            return { sTok, eTok, text: c.text };
        });

        // Kiểm tra trường hợp hiếm AI ghi MM:SS:00 thay vì 00:MM:SS (chỉ đổi khi hmsSec vượt rất xa safeEnd còn mmssSec nằm gọn trong khung)
        let convertedColCount = 0;
        const resolveTokenSec = (tok, fallbackSec) => {
            if (!tok) return fallbackSec;
            if (tok.isThreePart && tok.hmsSec > Math.max(safeEnd * 2, safeEnd + 180)) {
                const fitsGlobalMmss = (tok.mmssSec >= Math.max(0, safeStart - 2)) && (tok.mmssSec <= safeEnd + 5);
                const fitsLocalMmss = (tok.mmssSec >= 0) && (tok.mmssSec <= localLimit);
                if (fitsGlobalMmss || fitsLocalMmss) {
                    convertedColCount++;
                    return tok.mmssSec;
                }
            }
            return tok.hmsSec;
        };

        const items = parsedTokens.map((row, idx) => {
            let startSec = resolveTokenSec(row.sTok, safeStart + idx * 3);
            let endSec = resolveTokenSec(row.eTok, startSec + 3.0);
            if (endSec <= startSec) endSec = startSec + 2.0;
            return { startSec, endSec, text: row.text };
        });

        if (convertedColCount > 0) {
            addLog(`🕒 [Phân đoạn ${chunkIndex + 1}] Phát hiện AI nhầm cột HH:MM:SS ↔ MM:SS (${convertedColCount} mốc) → Quy đổi cục bộ về mốc chuẩn.`, "warning");
        }

        // Xử lý mốc trả về thông minh (Chống nhầm local/global):
        // Chỉ khi chunkIndex > 0 VÀ toàn bộ mốc đều nhỏ hơn localLimit (và câu đầu < chunkStartSec - 2) mới cộng chunkStartSec = i * chunkLenSec
        const allBelowLocalLimit = items.every(it => it.startSec < localLimit && it.endSec < localLimit);
        const firstBelowChunkStart = items.length > 0 && items[0].startSec < (safeStart - 2);
        const isLocalClockFallback = (chunkIndex > 0) && allBelowLocalLimit && firstBelowChunkStart;

        if (isLocalClockFallback) {
            const exactOffsetSec = chunkIndex * chunkLenSec;
            for (const it of items) {
                it.startSec += exactOffsetSec;
                it.endSec += exactOffsetSec;
            }
            addLog(`🔁 [Phân đoạn ${chunkIndex + 1}] AI đếm cục bộ từ 00:00 → Cộng đúng chunkStartSec = ${exactOffsetSec}s (${formatSecondsToMMSS(exactOffsetSec)}, KHÔNG cộng dồn ffprobe).`, "warning");
        } else if (chunkIndex > 0) {
            addLog(`🎯 [Phân đoạn ${chunkIndex + 1}] AI đã đọc trực tiếp Đồng Hồ Toàn Cục (${formatSecondsToMMSS(safeStart)} → ${formatSecondsToMMSS(safeEnd)}) — giữ nguyên 100% mốc thật!`, "dim");
        }

        // Strict Anchor Preservation: giữ nguyên startSec thật; chỉ kẹp riêng từng câu ngoại lai vượt quá chunkEndSec về chunkEndSec - 0.2
        let clampedCount = 0;
        for (let i = 0; i < items.length; i++) {
            const it = items[i];
            if (it.startSec < Math.max(0, safeStart - 2)) {
                it.startSec = safeStart;
                clampedCount++;
            }
            if (it.startSec > outlierCeilingStart) {
                it.startSec = outlierCeilingStart;
                it.endSec = safeEnd;
                clampedCount++;
            } else if (it.endSec > safeEnd) {
                it.endSec = safeEnd;
                clampedCount++;
            }
            if (it.endSec <= it.startSec + 0.2) {
                it.endSec = Math.min(safeEnd, it.startSec + 1.5);
                if (it.endSec <= it.startSec) it.endSec = it.startSec + 0.2;
            }
            // Không đẩy startSec của câu sau — nếu câu trước trùm sang câu sau thì chỉ cắt ngắn endSec của câu trước
            if (i > 0 && items[i - 1].endSec > it.startSec && it.startSec > items[i - 1].startSec + 0.2) {
                items[i - 1].endSec = Math.max(items[i - 1].startSec + 0.2, it.startSec - 0.05);
            }
        }

        if (clampedCount > 0) {
            addLog(`🛡️ [Phân đoạn ${chunkIndex + 1}] Đã kẹp cục bộ ${clampedCount} mốc ngoại lai vào [${formatSecondsToMMSS(safeStart)} → ${formatSecondsToMMSS(safeEnd)}] (KHÔNG co giãn các câu đúng xung quanh).`, "warning");
        }

        return items.map((it, idx) => {
            const sMs = Math.max(0, Math.round(it.startSec * 1000));
            const eMs = Math.max(sMs + 200, Math.round(it.endSec * 1000));
            return `${idx + 1}\r\n${msToTimeStr(sMs)} --> ${msToTimeStr(eMs)}\r\n${it.text}`;
        }).join('\r\n\r\n') + '\r\n\r\n';
    }

    function clampSegmentsToSequenceDuration(segments, sequenceDurationSec) {
        if (!Array.isArray(segments) || segments.length === 0 || !sequenceDurationSec || sequenceDurationSec <= 0) {
            return segments || [];
        }
        const maxSec = Number(sequenceDurationSec);
        const safeStartCeiling = Math.max(0, maxSec - 0.2);
        let clampedCount = 0;

        const out = segments.map((seg, idx) => {
            let s = Math.max(0, Number(seg.startSec) || 0);
            let e = Math.max(s + 0.2, Number(seg.endSec) || (s + 2.5));

            // Strict Anchor Preservation: chỉ kẹp riêng từng câu vượt quá maxSec, tuyệt đối không co giãn các câu đúng
            if (s > safeStartCeiling) {
                s = safeStartCeiling;
                e = maxSec;
                clampedCount++;
            } else if (e > maxSec) {
                e = maxSec;
                clampedCount++;
            }

            const sMs = Math.max(0, Math.round(s * 1000));
            const eMs = Math.max(sMs + 200, Math.round(e * 1000));
            return {
                ...seg,
                id: seg.id || (idx + 1),
                startSec: sMs / 1000,
                endSec: eMs / 1000,
                timecode: `${msToTimeStr(sMs)} --> ${msToTimeStr(eMs)}`
            };
        });

        if (clampedCount > 0) {
            addLog(`🔒 Đã kẹp cục bộ ${clampedCount} câu vượt trần Sequence (${formatSecondsToMMSS(maxSec)} / ${maxSec.toFixed(2)}s) — giữ nguyên 100% mốc gốc các câu đúng.`, "warning");
        }
        return out;
    }

    function clampChaptersToSequenceDuration(chapters, sequenceDurationSec) {
        if (!Array.isArray(chapters) || chapters.length === 0 || !sequenceDurationSec || sequenceDurationSec <= 0) {
            return chapters || [];
        }
        const maxChapterStart = Math.max(0, sequenceDurationSec - 1.0);
        const filtered = [];
        for (const ch of chapters) {
            if (!ch || !ch.title) continue;
            const s = Math.max(0, Number(ch.startSec) || 0);
            if (s > sequenceDurationSec) continue;
            const clampedStart = Math.min(s, maxChapterStart);
            if (filtered.length === 0 || clampedStart - filtered[filtered.length - 1].startSec >= 3) {
                filtered.push({
                    startSec: Math.round(clampedStart * 100) / 100,
                    title: ch.title
                });
            }
        }
        return filtered;
    }

    // ==========================================
    // ĐIỀU PHỐI BƯỚC 1: TÁCH CHUNK TỪ PROXY_STAMPED.MP4 & GỬI SONG SONG (GLOBAL TIMECODE)
    // ==========================================
    async function processChunks(stampedProxyPath, totalDuration, useFfmpeg, apiKey, systemPrompt, selectedLanguage, modelCandidates, storyContextValue, tempFilesTracker, uploadedFileResources) {
        const CHUNK_LEN_SEC = 90;
        const CONCURRENCY_LIMIT = 4;
        const shouldChunk = totalDuration > 95 && useFfmpeg;
        let srtChunksResults = [];
        const activePrimary = Array.isArray(modelCandidates) ? modelCandidates[0] : modelCandidates;

        if (!shouldChunk) {
            const measuredDur = await getActualVideoDurationSec(stampedProxyPath);
            const effectiveDuration = (measuredDur && measuredDur > 0) ? measuredDur : totalDuration;

            const singleRange = `00:00 → ${formatSecondsToMMSS(effectiveDuration)}`;
            addLog(`📏 Phân đoạn 1/1: khung giờ toàn cục 00:00 → ${formatSecondsToMMSS(effectiveDuration)} (${effectiveDuration.toFixed(1)}s)`, "dim");

            ProgressTracker.completeStage('segment', 'Cắt 1 đoạn');
            ProgressTracker.initChunks(1, [singleRange]);
            ProgressTracker.startStage('step1', 'Đang chạy: Bước 1 - Quét AI (còn 1/1 phân đoạn)');
            ProgressTracker.updateChunk(0, 'running', '', { model: activePrimary, statusText: 'Đang upload video' });

            addLog(`BƯỚC 1: Video dài ${effectiveDuration.toFixed(1)}s, gửi trực tiếp proxy_stamped lên ${activePrimary}...`, "step");
            try {
                const fallbackOptions = { sourcePath: stampedProxyPath, startSec: 0, durationSec: effectiveDuration };
                const { activeFile, uploadedFile } = await uploadAndActivateVideo(stampedProxyPath, apiKey, fallbackOptions, tempFilesTracker);
                uploadedFileResources.push(uploadedFile);

                const srtResult = await generateChunkWithRetry(
                    activeFile.uri, apiKey, systemPrompt, selectedLanguage, modelCandidates, 0, effectiveDuration, 0, 1, storyContextValue
                );
                deleteGeminiFile(uploadedFile.name, apiKey);
                const normalizedSingle = normalizeChunkGlobalTimecodes(srtResult, 0, effectiveDuration, CHUNK_LEN_SEC, 0);
                const singleCueCount = parseSrtBlocksStrict(normalizedSingle).length;
                ProgressTracker.updateChunk(0, 'done', `${singleCueCount}c`, { statusText: `Hoàn tất (${singleCueCount} câu)` });
                srtChunksResults.push({ chunkIndex: 0, srt: normalizedSingle });
            } catch (singleErr) {
                ProgressTracker.updateChunk(0, 'error', '', { statusText: singleErr.message });
                throw singleErr;
            }
        } else {
            ProgressTracker.startStage('segment', 'Đang chạy: Cắt phân đoạn chuẩn xác từ proxy_stamped.mp4...');
            const chunkItems = await segmentStampedProxyIntoChunks(stampedProxyPath, totalDuration, CHUNK_LEN_SEC, tempFilesTracker);
            const totalChunks = chunkItems.length;
            const chunkRanges = chunkItems.map(c => `${formatSecondsToMMSS(c.chunkStartSec)} ➔ ${formatSecondsToMMSS(c.chunkEndSec)}`);

            ProgressTracker.completeStage('segment', `Cắt ${totalChunks} đoạn`);
            ProgressTracker.initChunks(totalChunks, chunkRanges);
            ProgressTracker.startStage('step1', `Đang chạy: Bước 1 - Quét AI (còn ${totalChunks}/${totalChunks} phân đoạn)`);

            addLog(`BƯỚC 1: Gửi song song ${totalChunks} phân đoạn đọc Đồng Hồ Toàn Cục (Model ưu tiên: ${activePrimary}, tự động chuyển đổi sang ${modelCandidates.length - 1} model khác nếu lỗi)...`, "step");

            let completedChunksCount = 0;
            let abortWorkers = false;

            const processOneChunk = async (chunk) => {
                const { chunkIndex, chunkPath, chunkStartSec, chunkEndSec, chunkDurationSec, chunkLenSec } = chunk;
                const chunkLabel = `[Phân đoạn ${chunkIndex + 1}/${totalChunks}]`;
                const timeRangeStr = `${formatSecondsToMMSS(chunkStartSec)} ➔ ${formatSecondsToMMSS(chunkEndSec)}`;

                try {
                    ProgressTracker.updateChunk(chunkIndex, 'running', '', {
                        model: activePrimary,
                        statusText: 'Đang chuẩn bị & upload phân đoạn'
                    });

                    // Tự động phục hồi file phân đoạn từ proxy_stamped.mp4 nếu bị trình dọn rác xoá
                    if (!fs.existsSync(chunkPath) || fs.statSync(chunkPath).size < 1024) {
                        addLog(`🔄 ${chunkLabel} Phát hiện file tạm bị thiếu, đang tự động cắt lại từ proxy_stamped.mp4 (${timeRangeStr})...`, "warning");
                        const dirOfChunk = path.dirname(chunkPath);
                        if (!fs.existsSync(dirOfChunk)) {
                            fs.mkdirSync(dirOfChunk, { recursive: true });
                        }
                        await extractChunkFromStampedProxy(stampedProxyPath, chunkStartSec, chunkDurationSec, chunkPath);
                    }

                    const chunkSize = fs.existsSync(chunkPath) ? fs.statSync(chunkPath).size : 0;
                    addLog(`🚀 ${chunkLabel} Upload (${formatBytes(chunkSize)}, ${timeRangeStr})...`, "dim");
                    const fallbackOptions = { sourcePath: stampedProxyPath, startSec: chunkStartSec, durationSec: chunkDurationSec };
                    const { activeFile, uploadedFile } = await uploadAndActivateVideo(chunkPath, apiKey, fallbackOptions, tempFilesTracker);
                    uploadedFileResources.push(uploadedFile);

                    const chunkRawSrt = await generateChunkWithRetry(
                        activeFile.uri, apiKey, systemPrompt, selectedLanguage, modelCandidates, chunkStartSec, chunkEndSec, chunkIndex, totalChunks, storyContextValue
                    );

                    deleteGeminiFile(uploadedFile.name, apiKey);

                    // Xử lý mốc trả về thông minh (Global Timecode, KHÔNG cộng dồn offset từ ffprobe, KHÔNG co giãn)
                    const globalNormalizedSrt = normalizeChunkGlobalTimecodes(
                        chunkRawSrt, chunkStartSec, chunkEndSec, chunkLenSec, chunkIndex
                    );
                    const chunkCueCount = parseSrtBlocksStrict(globalNormalizedSrt).length;

                    completedChunksCount++;
                    ProgressTracker.updateChunk(chunkIndex, 'done', `${chunkCueCount}c`, {
                        statusText: `Hoàn tất (${chunkCueCount} câu)`
                    });

                    addLog(`✅ ${chunkLabel} Hoàn tất ${timeRangeStr}: ${chunkCueCount} câu phụ đề (${completedChunksCount}/${totalChunks})`, "success");

                    return {
                        chunkIndex: chunkIndex,
                        srt: globalNormalizedSrt
                    };
                } catch (err) {
                    abortWorkers = true;
                    ProgressTracker.updateChunk(chunkIndex, 'error', '', { statusText: err.message });
                    addLog(`❌ ${chunkLabel} Thất bại: ${err.message}`, "error");
                    throw err;
                }
            };

            const results = new Array(totalChunks);
            let nextIdx = 0;
            const workerCount = Math.min(CONCURRENCY_LIMIT, totalChunks);
            const workers = Array.from({ length: workerCount }, async () => {
                while (nextIdx < totalChunks && !abortWorkers) {
                    const currentIdx = nextIdx++;
                    if (currentIdx < totalChunks) {
                        results[currentIdx] = await processOneChunk(chunkItems[currentIdx]);
                    }
                }
            });

            // Đợi TẤT CẢ các worker đang chạy kết thúc hẳn rồi mới cho phép chuyển tiếp hoặc dọn file tạm trong finally
            const settledWorkers = await Promise.allSettled(workers);
            const rejectedWorker = settledWorkers.find(s => s.status === 'rejected');
            if (rejectedWorker) {
                throw rejectedWorker.reason;
            }
            srtChunksResults = results;
        }

        srtChunksResults.sort((a, b) => a.chunkIndex - b.chunkIndex);
        const orderedSrtList = srtChunksResults.map(r => r.srt);

        const mergedSrt = mergeSrtChunks(orderedSrtList);
        const totalStep1Cues = parseSrtBlocksStrict(mergedSrt).length;
        ProgressTracker.completeStage('step1', `Bước 1 (${totalStep1Cues} câu)`);
        return mergedSrt;
    }

    // ==========================================
    // BƯỚC 3: TẠO CHAPTERS TỰ ĐỘNG TỪ KỊCH BẢN BƯỚC 2 (YOUTUBE & PREMIERE MARKERS)
    // ==========================================
    async function generateVideoChapters(refinedSrt, storyContext, language, apiKey, modelCandidatesInput = ['gemini-3.8-flash'], totalDurationSec = 0) {
        const cues = parseSrtToCues(refinedSrt);
        if (cues.length === 0) return [];

        const candidates = Array.isArray(modelCandidatesInput) && modelCandidatesInput.length > 0
            ? modelCandidatesInput
            : [resolvePrimaryModel(modelCandidatesInput)];

        const condensedScript = cues.map(c => ({
            id: c.index,
            startSec: Math.round(c.startSec * 10) / 10,
            time: formatSecondsToMMSS(c.startSec),
            text: c.text.replace(/\r?\n/g, ' ').trim()
        }));

        const maxDur = totalDurationSec > 0 ? totalDurationSec : (cues[cues.length - 1].endSec || 0);
        const desiredCount = maxDur > 360 ? '5 to 8' : (maxDur > 120 ? '4 to 6' : '3 to 5');

        const chapterPrompt =
`Bạn là biên tập viên YouTube & Premiere Pro chuyên nghiệp.
Dựa vào kịch bản phụ đề có mốc thời gian bên dưới (tổng thời lượng ~${formatSecondsToMMSS(maxDur)}), hãy tạo danh sách ${desiredCount} Chapter (Mốc chương) súc tích, hấp dẫn và đúng diễn biến video bằng ngôn ngữ: ${language}.
${storyContext ? `Chủ đề video: ${storyContext}` : ''}

QUY TẮC BẮT BUỘC:
1. Chapter đầu tiên PHẢI bắt đầu từ startSec = 0 (hoặc mốc câu đầu tiên).
2. Các mốc startSec phải tăng dần tuyệt đối, cách nhau tối thiểu 12 giây và nhỏ hơn ${Math.max(10, Math.floor(maxDur))}.
3. Tên mỗi chapter ("title") ngắn gọn 2–6 từ, rõ ràng, không đánh số thứ tự đầu dòng.
4. Trả về DUY NHẤT mảng JSON hợp lệ theo dạng: [{"startSec": 0, "title": "..."}, ...]

KỊCH BẢN (${condensedScript.length} câu):
${JSON.stringify(condensedScript)}`;

        const maxAttempts = Math.min(4, Math.max(2, candidates.length));
        const triedModels = new Set();

        for (let attempt = 0; attempt < maxAttempts; attempt++) {
            let currentModel = candidates.find(m => !triedModels.has(m)) || candidates[attempt % candidates.length];
            triedModels.add(currentModel);

            const generateUrl = `https://generativelanguage.googleapis.com/v1beta/models/${currentModel}:generateContent?key=${apiKey}`;
            const requestBody = JSON.stringify({
                contents: [{ role: "user", parts: [{ text: chapterPrompt }] }],
                generationConfig: {
                    temperature: 0.4,
                    maxOutputTokens: 2048,
                    responseMimeType: "application/json"
                }
            });

            try {
                const res = await makeHttpRequest(generateUrl, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Content-Length': Buffer.byteLength(requestBody)
                    }
                }, requestBody);

                if (res.statusCode < 200 || res.statusCode >= 300) {
                    throw new Error(`HTTP ${res.statusCode}: ${res.body.slice(0, 150)}`);
                }

                const data = JSON.parse(res.body);
                const rawText = extractCandidateText(data.candidates?.[0]);
                const arr = parseJsonArrayFromAI(rawText);
                if (!Array.isArray(arr) || arr.length === 0) {
                    throw new Error("Không trích xuất được mảng JSON Chapters.");
                }

                const normalized = [];
                for (const item of arr) {
                    if (!item || typeof item.title !== 'string' || !item.title.trim()) continue;
                    let sec = Number(item.startSec);
                    if (isNaN(sec) || sec < 0) sec = 0;
                    if (maxDur > 5 && sec >= maxDur - 2) continue;
                    normalized.push({
                        startSec: Math.round(sec * 100) / 100,
                        title: item.title.replace(/\r?\n/g, ' ').trim()
                    });
                }

                normalized.sort((a, b) => a.startSec - b.startSec);

                // Loại bỏ các mốc quá sát nhau (< 5s)
                const deduped = [];
                for (const ch of normalized) {
                    if (deduped.length === 0 || (ch.startSec - deduped[deduped.length - 1].startSec >= 5)) {
                        deduped.push(ch);
                    }
                }

                if (deduped.length > 0) {
                    promoteWorkingModel(candidates, currentModel);
                    return deduped;
                }
            } catch (err) {
                demoteFailedModel(candidates, currentModel);
                if (attempt < maxAttempts - 1) {
                    addLog(`⚠️ [Bước 3 Chapters] Model "${currentModel}" lỗi (${(err.message || '').slice(0, 100)}), thử model khác...`, "warning");
                    await sleep(1500);
                }
            }
        }

        addLog("⚠️ Không thể tạo Chapters tự động từ AI, tiếp tục quy trình bình thường.", "warning");
        return [];
    }

    function formatChaptersTextFile(chapters) {
        if (!Array.isArray(chapters) || chapters.length === 0) return '';
        return chapters.map(ch => `${formatSecondsToMMSS(ch.startSec)} ${ch.title}`).join('\r\n') + '\r\n';
    }

    // ==========================================
    // MODAL DUYỆT KỊCH BẢN TRƯỚC KHI SINH VOICE (PROMISE-BASED PAUSE)
    // ==========================================
    function autoResizeTextarea(ta) {
        if (!ta) return;
        ta.style.height = 'auto';
        ta.style.height = `${Math.max(36, ta.scrollHeight)}px`;
    }

    function resizeAllReviewTextareas() {
        if (!reviewListContainer) return;
        const allAreas = reviewListContainer.querySelectorAll('.review-textarea');
        allAreas.forEach(autoResizeTextarea);
    }

    function showReviewModalAlert(message) {
        if (!reviewModalAlert) return;
        if (message) {
            reviewModalAlert.textContent = message;
            reviewModalAlert.style.display = 'block';
        } else {
            reviewModalAlert.textContent = '';
            reviewModalAlert.style.display = 'none';
        }
    }

    function evaluateReviewTimingHealth() {
        if (!activeReviewSession || !reviewListContainer) {
            if (reviewTimingBanner) reviewTimingBanner.style.display = 'none';
            return 0;
        }

        const items = activeReviewSession.items;
        const checkedIndices = [];
        for (let i = 0; i < items.length; i++) {
            if (items[i].checked) checkedIndices.push(i);
        }

        const tightInfoByIdx = new Map();
        for (let p = 0; p < checkedIndices.length; p++) {
            const idx = checkedIndices[p];
            const cur = items[idx];
            const wc = countWords(cur.text);
            const gapToNextSec = (p < checkedIndices.length - 1)
                ? (items[checkedIndices[p + 1]].startSec - cur.startSec)
                : Math.max(0.1, cur.endSec - cur.startSec);
            const safeSpan = Math.max(0.1, gapToNextSec);
            const wps = wc / safeSpan;

            if (gapToNextSec < 2.5 || wps > 3.0) {
                tightInfoByIdx.set(idx, {
                    gapSec: gapToNextSec,
                    wps: wps,
                    tooClose: gapToNextSec < 2.5,
                    tooFast: wps > 3.0
                });
            }
        }

        for (let idx = 0; idx < items.length; idx++) {
            const cardEl = reviewListContainer.querySelector(`.review-item[data-idx="${idx}"]`);
            if (!cardEl) continue;
            const info = tightInfoByIdx.get(idx);
            cardEl.classList.toggle('timing-tight', Boolean(info));
            const tightBadge = cardEl.querySelector('.review-tight-badge');
            if (tightBadge) {
                if (info) {
                    const reasonParts = [];
                    if (info.tooClose) reasonParts.push(`cách câu sau ${Math.max(0, info.gapSec).toFixed(1)}s`);
                    if (info.tooFast) reasonParts.push(`${info.wps.toFixed(1)} từ/s`);
                    tightBadge.textContent = `⚠️ Quá sát (${reasonParts.join(' • ')})`;
                } else {
                    tightBadge.textContent = '';
                }
            }
        }

        const crampedCount = tightInfoByIdx.size;
        if (reviewTimingBanner && reviewTimingBannerText) {
            if (crampedCount > 0) {
                reviewTimingBannerText.textContent = `⚠️ Phát hiện ${crampedCount} câu có mốc thời gian quá sát (< 2.5s) — dễ gây trôi/dính giọng!`;
                reviewTimingBanner.style.display = 'flex';
            } else {
                reviewTimingBanner.style.display = 'none';
            }
        }
        return crampedCount;
    }

    function autoSpreadCrampedReviewItems() {
        if (!activeReviewSession || !reviewListContainer) return;
        const items = activeReviewSession.items;
        const checkedIndices = [];
        for (let i = 0; i < items.length; i++) {
            if (items[i].checked) checkedIndices.push(i);
        }
        if (checkedIndices.length === 0) return;

        const getNeededSlot = (it) => {
            const wc = countWords(it.text);
            return Math.max(2.65, wc / 2.6 + 0.3);
        };

        const isCheckedPosTight = (p) => {
            const cur = items[checkedIndices[p]];
            const wc = countWords(cur.text);
            const gapToNext = (p < checkedIndices.length - 1)
                ? (items[checkedIndices[p + 1]].startSec - cur.startSec)
                : Math.max(0.1, cur.endSec - cur.startSec);
            return (gapToNext < 2.5) || (wc / Math.max(0.1, gapToNext) > 3.0);
        };

        let touchedCount = 0;
        let p = 0;
        while (p < checkedIndices.length) {
            if (!isCheckedPosTight(p)) {
                p++;
                continue;
            }

            const clusterStart = p;
            let clusterEnd = p;
            let clusterNeeded = getNeededSlot(items[checkedIndices[p]]);
            const winStart = items[checkedIndices[clusterStart]].startSec;

            // Mở rộng cụm câu bị dồn cho tới khi tìm được khoảng trống đủ rộng phía sau
            while (clusterEnd < checkedIndices.length - 1) {
                const nextAnchorStart = items[checkedIndices[clusterEnd + 1]].startSec;
                const availSpan = nextAnchorStart - winStart;
                if (availSpan >= clusterNeeded && !isCheckedPosTight(clusterEnd + 1)) {
                    break;
                }
                clusterEnd++;
                clusterNeeded += getNeededSlot(items[checkedIndices[clusterEnd]]);
            }

            let winEnd;
            if (clusterEnd < checkedIndices.length - 1) {
                const nextAnchorStart = items[checkedIndices[clusterEnd + 1]].startSec;
                winEnd = Math.max(winStart + clusterNeeded, nextAnchorStart);
            } else {
                const seqEnd = (latestSequenceDurationSec > 0)
                    ? latestSequenceDurationSec
                    : items[checkedIndices[clusterEnd]].endSec;
                const naturalTailEnd = Math.max(winStart + clusterNeeded, seqEnd);
                // Nếu phần đuôi còn trống quá rộng (vd 60s cho 2 câu), chỉ giãn tối đa 1.6x thời lượng cần
                winEnd = Math.min(naturalTailEnd, winStart + Math.max(clusterNeeded * 1.6, clusterNeeded + 4.0));
                winEnd = Math.max(winEnd, winStart + clusterNeeded);
            }

            const span = Math.max(clusterNeeded, winEnd - winStart);
            const clusterLen = clusterEnd - clusterStart + 1;
            const weights = [];
            let totalWeight = 0;
            for (let k = clusterStart; k <= clusterEnd; k++) {
                const w = getNeededSlot(items[checkedIndices[k]]);
                weights.push(w);
                totalWeight += w;
            }

            let cursor = winStart;
            for (let j = 0; j < clusterLen; j++) {
                const itemIdx = checkedIndices[clusterStart + j];
                const it = items[itemIdx];
                const slot = (weights[j] / totalWeight) * span;
                const sMs = Math.max(0, Math.round(cursor * 1000));
                const rawEndSec = (j === clusterLen - 1)
                    ? Math.max(cursor + Math.max(2.55, weights[j] - 0.15), cursor + Math.min(slot, weights[j] * 1.35))
                    : Math.max(cursor + 2.5, cursor + slot - 0.15);
                const eMs = Math.max(sMs + 2500, Math.round(rawEndSec * 1000));

                it.startSec = sMs / 1000;
                it.endSec = eMs / 1000;
                it.startStr = msToTimeStr(sMs);
                it.endStr = msToTimeStr(eMs);
                it.timecode = `${it.startStr} --> ${it.endStr}`;

                const cardEl = reviewListContainer.querySelector(`.review-item[data-idx="${itemIdx}"]`);
                if (cardEl) {
                    const tcEl = cardEl.querySelector('.review-timecode');
                    const durEl = cardEl.querySelector('.review-duration');
                    if (tcEl) tcEl.textContent = `${it.startStr} → ${it.endStr}`;
                    if (durEl) durEl.textContent = `${Math.max(0.1, it.endSec - it.startSec).toFixed(1)}s`;
                }

                cursor += slot;
                touchedCount++;
            }

            p = clusterEnd + 1;
        }

        const remainingTight = evaluateReviewTimingHealth();
        if (touchedCount > 0) {
            addLog(`🛠️ Đã tự giãn mốc giờ cho ${touchedCount} câu bị dồn sát trong Tab Duyệt${remainingTight === 0 ? ' — 100% mốc giờ đã thông thoáng!' : ` (còn ${remainingTight} câu cần kiểm tra thêm).`}`, "success");
            SessionStore.scheduleDebouncedSave();
        }
    }

    function stopLineAudioPreview() {
        if (currentLineAudio) {
            try {
                currentLineAudio.pause();
                currentLineAudio.currentTime = 0;
            } catch (e) {}
            currentLineAudio = null;
        }
        if (currentPlayingLineBtn) {
            currentPlayingLineBtn.classList.remove('playing');
            currentPlayingLineBtn.textContent = '🔊 Nghe thử';
            currentPlayingLineBtn = null;
        }
    }

    function playLineAudio(item, playBtn) {
        if (!item || !item.cachedMp3Path || !fs || !fs.existsSync(item.cachedMp3Path)) {
            addLog(`⚠️ Câu #${item ? item.id : '?'} chưa có file Voice cache. Hãy bấm "🔄 Sinh lại câu này".`, "warning");
            return;
        }

        if (currentPlayingLineBtn === playBtn && currentLineAudio) {
            stopLineAudioPreview();
            return;
        }

        stopVoicePreview();
        stopLineAudioPreview();

        try {
            const fileUrl = 'file:///' + item.cachedMp3Path.replace(/\\/g, '/') + '?t=' + Date.now();
            const audio = new Audio(fileUrl);
            currentLineAudio = audio;
            currentPlayingLineBtn = playBtn;
            if (playBtn) {
                playBtn.classList.add('playing');
                playBtn.textContent = '⏹️ Dừng';
            }
            audio.addEventListener('ended', stopLineAudioPreview);
            audio.addEventListener('error', () => {
                addLog(`❌ Không thể phát file Voice cache của câu #${item.id}.`, "error");
                stopLineAudioPreview();
            });
            const p = audio.play();
            if (p && typeof p.catch === 'function') {
                p.catch((err) => {
                    addLog(`❌ Lỗi phát nghe thử câu #${item.id}: ${err.message || err}`, "error");
                    stopLineAudioPreview();
                });
            }
        } catch (err) {
            addLog(`❌ Không thể phát audio câu #${item.id}: ${err.message}`, "error");
            stopLineAudioPreview();
        }
    }

    function updateSingleReviewCardCacheUI(cardEl, item) {
        if (!cardEl || !item) return;
        const state = getLineCacheState(item);
        const badgeEl = cardEl.querySelector('.review-voice-badge');
        const playBtn = cardEl.querySelector('.btn-play-line');

        if (badgeEl) {
            badgeEl.classList.remove('cached', 'stale');
            if (state.status === 'cached') {
                badgeEl.classList.add('cached');
                badgeEl.textContent = '🟢 Đã có Voice';
            } else if (state.status === 'stale') {
                badgeEl.classList.add('stale');
                badgeEl.textContent = '🟡 Đã sửa chữ (cần sinh lại)';
            } else {
                badgeEl.textContent = '';
            }
        }

        if (playBtn) {
            playBtn.disabled = !state.hasFile;
            playBtn.classList.toggle('has-audio', state.hasFile);
            if (!state.hasFile && currentPlayingLineBtn === playBtn) {
                stopLineAudioPreview();
            }
        }
    }

    function refreshAllReviewCardCacheBadges() {
        if (!activeReviewSession || !reviewListContainer) return;
        activeReviewSession.items.forEach((item, idx) => {
            const cardEl = reviewListContainer.querySelector(`.review-item[data-idx="${idx}"]`);
            if (cardEl) {
                updateSingleReviewCardCacheUI(cardEl, item);
            }
        });
    }

    async function regenerateSingleLine(item, idx, cardEl) {
        if (!item || !cardEl) return;

        const elevenApiKey = elevenApiKeyInput ? elevenApiKeyInput.value.trim() : '';
        const voiceId = elevenVoiceIdSelect ? elevenVoiceIdSelect.value : '';
        const modelId = (elevenModelIdSelect && elevenModelIdSelect.value) ? elevenModelIdSelect.value : 'eleven_v4';
        const voiceSettings = getElevenVoiceSettings();

        if (!elevenApiKey) {
            showReviewModalAlert('⚠️ Chưa nhập ElevenLabs API Key! Hãy sang tab "🎙️ Giọng đọc" nhập API Key trước khi sinh lại câu này.');
            addLog('⚠️ Chưa có ElevenLabs API Key để sinh lại câu lẻ.', 'warning');
            return;
        }
        if (!voiceId) {
            showReviewModalAlert('⚠️ Chưa chọn Giọng đọc ElevenLabs! Hãy sang tab "🎙️ Giọng đọc" bấm "🔗 Kiểm tra & Tải Giọng" và chọn 1 giọng.');
            addLog('⚠️ Chưa chọn Giọng đọc ElevenLabs để sinh lại câu lẻ.', 'warning');
            return;
        }

        // BẮT BUỘC chỉ lấy item.text (Tiếng Anh), tuyệt đối không dùng viText
        const enText = String(item.text || '').replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim();
        if (!enText) {
            showReviewModalAlert(`⚠️ Câu #${item.id} đang trống nội dung tiếng Anh!`);
            return;
        }

        const regenBtn = cardEl.querySelector('.btn-regen-line');
        const playBtn = cardEl.querySelector('.btn-play-line');
        if (regenBtn && regenBtn.disabled) return;

        showReviewModalAlert('');
        stopLineAudioPreview();

        if (regenBtn) {
            regenBtn.disabled = true;
            regenBtn.classList.add('loading');
            regenBtn.textContent = '⏳ Đang sinh...';
        }

        try {
            saveSettings();
            const sessionKey = (currentSessionState && currentSessionState.sessionKey)
                ? currentSessionState.sessionKey
                : SessionStore.sanitizeSessionKey('quick_session');
            if (!currentSessionState) {
                currentSessionState = {
                    sessionKey: sessionKey,
                    sequenceName: sessionKey,
                    baseName: sessionKey,
                    outputDir: getSafeWorkDir(),
                    sequenceDurationSec: latestSequenceDurationSec || 0,
                    timelineCeilingSec: latestSequenceDurationSec || 0,
                    firstClipStartSec: latestTimelineOffsetSec || 0,
                    renderedViaPremiereDirect: false,
                    seqSettings: { width: 1920, height: 1080, fps: 29.97, timebase: 30 },
                    chapters: latestVideoChapters || [],
                    segments: activeReviewSession ? activeReviewSession.items : []
                };
            }

            const cacheDir = SessionStore.getTtsCacheDir(sessionKey);
            const outMp3Path = path.join(cacheDir, `line_${item.id}.mp3`);

            // Lấy ngữ cảnh câu liền trước & liền sau (chỉ tiếng Anh)
            const allItems = activeReviewSession ? activeReviewSession.items : [];
            let prevEn = '';
            let nextEn = '';
            for (let p = idx - 1; p >= 0; p--) {
                if (allItems[p] && allItems[p].checked && allItems[p].text) {
                    prevEn = String(allItems[p].text).replace(/\r?\n/g, ' ').trim();
                    break;
                }
            }
            for (let n = idx + 1; n < allItems.length; n++) {
                if (allItems[n] && allItems[n].checked && allItems[n].text) {
                    nextEn = String(allItems[n].text).replace(/\r?\n/g, ' ').trim();
                    break;
                }
            }

            addLog(`🔄 Đang tái sinh lẻ câu #${item.id} bằng ElevenLabs (${modelId})...`, "info");
            await requestElevenLabsTtsLine(elevenApiKey, voiceId, modelId, voiceSettings, enText, prevEn, nextEn, outMp3Path);

            item.cachedMp3Path = outMp3Path;
            item.audioHash = computeLineAudioHash(enText, voiceId, modelId, voiceSettings);
            const durSec = await getActualVideoDurationSec(outMp3Path);
            if (durSec > 0) item.actualDur = durSec;

            // Lưu session ngay sau khi sinh lẻ thành công
            SessionStore.saveCurrentSession();
            updateSingleReviewCardCacheUI(cardEl, item);
            updateReviewStats();

            addLog(`✅ Đã tái sinh xong câu #${item.id} (${durSec > 0 ? durSec.toFixed(2) + 's' : 'OK'}) — Đã lưu vào tts_cache & phát nghe thử!`, "success");
            loadElevenLabsData(true).catch(() => {});

            if (playBtn) {
                playLineAudio(item, playBtn);
            }
        } catch (err) {
            showReviewModalAlert(`❌ Lỗi tái sinh câu #${item.id}: ${err.message}`);
            addLog(`❌ Lỗi tái sinh lẻ câu #${item.id}: ${err.message}`, "error");
        } finally {
            if (regenBtn) {
                regenBtn.disabled = false;
                regenBtn.classList.remove('loading');
                regenBtn.textContent = '🔄 Sinh lại câu này';
            }
        }
    }

    function updateReviewStats() {
        if (!activeReviewSession) return;
        const items = activeReviewSession.items;
        const total = items.length;
        let selectedCount = 0;
        let totalChars = 0;
        let newCharsNeeded = 0;

        for (const item of items) {
            if (item.checked) {
                selectedCount++;
                const cleanText = String(item.text || '').replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim();
                totalChars += cleanText.length;
                const cacheState = getLineCacheState(item);
                if (!cacheState.isMatch) {
                    newCharsNeeded += cleanText.length;
                }
            }
        }

        if (reviewSelectedCount) {
            reviewSelectedCount.textContent = `${selectedCount} / ${total}`;
        }
        if (reviewCharCount) {
            reviewCharCount.textContent = totalChars.toLocaleString('en-US');
        }
        if (reviewNewCharCount) {
            reviewNewCharCount.textContent = newCharsNeeded.toLocaleString('en-US');
        }
        if (btnReviewSubOnly) {
            btnReviewSubOnly.disabled = selectedCount === 0;
        }
        if (btnReviewApproveVoice) {
            btnReviewApproveVoice.disabled = selectedCount === 0;
        }

        evaluateReviewTimingHealth();
    }

    function setAllReviewChecked(checkedState) {
        if (!activeReviewSession || !reviewListContainer) return;
        activeReviewSession.items.forEach((item, idx) => {
            item.checked = checkedState;
            const rowEl = reviewListContainer.querySelector(`.review-item[data-idx="${idx}"]`);
            if (rowEl) {
                rowEl.classList.toggle('excluded', !checkedState);
                const cb = rowEl.querySelector('.review-checkbox');
                if (cb) cb.checked = checkedState;
            }
        });
        showReviewModalAlert('');
        updateReviewStats();
        SessionStore.scheduleDebouncedSave();
    }

    function invertReviewSelection() {
        if (!activeReviewSession || !reviewListContainer) return;
        activeReviewSession.items.forEach((item, idx) => {
            item.checked = !item.checked;
            const rowEl = reviewListContainer.querySelector(`.review-item[data-idx="${idx}"]`);
            if (rowEl) {
                rowEl.classList.toggle('excluded', !item.checked);
                const cb = rowEl.querySelector('.review-checkbox');
                if (cb) cb.checked = item.checked;
            }
        });
        showReviewModalAlert('');
        updateReviewStats();
        SessionStore.scheduleDebouncedSave();
    }

    function selectBalancedRandomSegments(targetCount) {
        if (!activeReviewSession || !reviewListContainer) return;
        const segments = activeReviewSession.items;
        const N = Array.isArray(segments) ? segments.length : 0;
        if (N === 0) return;

        const countInputEl = randomSelectCountInput || document.getElementById('randomSelectCount');
        const rawVal = (targetCount !== undefined && targetCount !== null && targetCount !== '')
            ? targetCount
            : (countInputEl ? countInputEl.value : '20');
        const K = Math.max(2, parseInt(rawVal, 10) || 20);
        if (countInputEl) {
            const parsedDom = parseInt(countInputEl.value, 10);
            if (isNaN(parsedDom) || parsedDom < 2) {
                countInputEl.value = String(K);
            }
        }

        const selected = new Set();

        if (N <= K) {
            for (let i = 0; i < N; i++) {
                selected.add(i);
            }
        } else {
            // BẮT BUỘC luôn giữ câu đầu tiên (index 0) và câu cuối cùng (index N - 1)
            selected.add(0);
            selected.add(N - 1);

            const M = K - 2;

            // Lượt 1: Chia đều theo trục thời gian cho các câu ở phần giữa (1 ... N - 2)
            if (M > 0 && N > 2) {
                const tStart = Number(segments[1].startSec) || 0;
                const tEnd = Number(segments[N - 2].startSec) || 0;

                if (tEnd > tStart) {
                    const bucketSize = (tEnd - tStart) / M;
                    for (let b = 0; b < M; b++) {
                        const bStart = (b === 0) ? tStart : (tStart + b * bucketSize);
                        const isLastBucket = (b === M - 1);
                        const bEnd = isLastBucket ? tEnd : (tStart + (b + 1) * bucketSize);

                        const candidates = [];
                        for (let idx = 1; idx <= N - 2; idx++) {
                            if (selected.has(idx)) continue;
                            const t = Number(segments[idx].startSec) || 0;
                            const inBucket = isLastBucket
                                ? (t >= bStart && t <= bEnd)
                                : (t >= bStart && t < bEnd);
                            if (inBucket) {
                                candidates.push(idx);
                            }
                        }

                        if (candidates.length > 0) {
                            const pick = candidates[Math.floor(Math.random() * candidates.length)];
                            selected.add(pick);
                        }
                    }
                }
            }

            // Lượt 2: Bù đủ chính xác K câu vào các khoảng trống thời gian lớn nhất
            while (selected.size < K) {
                const sorted = Array.from(selected).sort((a, b) => a - b);
                let bestLeft = -1;
                let bestRight = -1;
                let bestGapTime = -Infinity;
                let bestIndexSpan = -1;

                for (let i = 0; i < sorted.length - 1; i++) {
                    const leftIdx = sorted[i];
                    const rightIdx = sorted[i + 1];
                    const indexSpan = rightIdx - leftIdx;
                    if (indexSpan <= 1) continue;

                    const gapTime = (Number(segments[rightIdx].startSec) || 0) - (Number(segments[leftIdx].startSec) || 0);
                    if (gapTime > bestGapTime || (gapTime === bestGapTime && indexSpan > bestIndexSpan)) {
                        bestGapTime = gapTime;
                        bestIndexSpan = indexSpan;
                        bestLeft = leftIdx;
                        bestRight = rightIdx;
                    }
                }

                if (bestLeft === -1) break;

                const gapCandidates = [];
                for (let idx = bestLeft + 1; idx < bestRight; idx++) {
                    if (!selected.has(idx)) {
                        gapCandidates.push(idx);
                    }
                }
                if (gapCandidates.length === 0) break;

                // Ưu tiên khu vực giữa khoảng trống nếu có từ 3 ứng viên trở lên
                let pickPool = gapCandidates;
                if (gapCandidates.length >= 3) {
                    const trim = Math.min(
                        Math.floor((gapCandidates.length - 1) / 2),
                        Math.max(1, Math.floor(gapCandidates.length * 0.25))
                    );
                    pickPool = gapCandidates.slice(trim, gapCandidates.length - trim);
                }

                const chosen = pickPool[Math.floor(Math.random() * pickPool.length)];
                selected.add(chosen);
            }
        }

        // Cập nhật đồng bộ dữ liệu, DOM, hiệu ứng làm mờ & bộ đếm
        segments.forEach((item, idx) => {
            const isChecked = selected.has(idx);
            item.checked = isChecked;
            const rowEl = reviewListContainer.querySelector(`.review-item[data-idx="${idx}"]`);
            if (rowEl) {
                rowEl.classList.toggle('excluded', !isChecked);
                const cb = rowEl.querySelector('.review-checkbox');
                if (cb) cb.checked = isChecked;
            }
        });

        showReviewModalAlert('');
        updateReviewStats();
        SessionStore.scheduleDebouncedSave();
        addLog(`🎲 Đã chọn ngẫu nhiên ${selected.size}/${N} câu phân bổ đều toàn video (khóa câu #1 và #${N}).`, "info");
    }

    function finalizeReviewModal(action) {
        if (!activeReviewSession) return;
        stopLineAudioPreview();

        if (action === 'cancel') {
            if (activeReviewSession.isStandalone) {
                showReviewModalAlert('');
                switchMainTab('run');
                return;
            }
            const resolver = activeReviewSession.resolve;
            activeReviewSession.resolve = null;
            activeReviewSession.isStandalone = true;
            if (btnReopenReviewModal) btnReopenReviewModal.style.display = 'inline-flex';
            if (reviewSessionPill) {
                reviewSessionPill.textContent = '⏹️ Đã hủy duyệt (Có thể duyệt lại)';
                reviewSessionPill.classList.remove('approved');
            }
            setReviewTabBadge('hidden');
            showReviewModalAlert('');
            switchMainTab('run');
            if (resolver) resolver({ action: 'cancel', approvedSegments: [] });
            return;
        }

        const approvedSegments = activeReviewSession.items
            .filter(item => item.checked)
            .map(item => ({
                id: item.id,
                startSec: item.startSec,
                endSec: item.endSec,
                timecode: item.timecode,
                visualAction: item.visualAction || '',
                viText: item.viText || '',
                audioHash: item.audioHash || '',
                cachedMp3Path: item.cachedMp3Path || '',
                actualStartSec: item.actualStartSec,
                actualEndSec: item.actualEndSec,
                actualDur: item.actualDur,
                text: String(item.text || '').replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim()
            }))
            .filter(item => item.text.length > 0);

        if (approvedSegments.length === 0) {
            showReviewModalAlert('⚠️ Cần chọn ít nhất 1 câu thoại có nội dung để tiếp tục!');
            return;
        }

        if (action === 'approve_voice') {
            const elevenKey = elevenApiKeyInput ? elevenApiKeyInput.value.trim() : '';
            const voiceId = elevenVoiceIdSelect ? elevenVoiceIdSelect.value : '';

            if (!elevenKey) {
                showReviewModalAlert('⚠️ Bạn chưa nhập ElevenLabs API Key! Hãy chuyển sang tab "🎙️ Giọng đọc" phía trên để nhập API Key & tải giọng, sau đó quay lại tab "📝 Duyệt & Chapters" để bấm Duyệt (hoặc chọn "Chỉ chèn Sub & Chapters").');
                addLog('⚠️ Chưa có ElevenLabs API Key để sinh Voice.', 'warning');
                return;
            }
            if (!voiceId) {
                showReviewModalAlert('⚠️ Bạn chưa chọn Giọng đọc ElevenLabs! Hãy sang tab "🎙️ Giọng đọc" bấm "🔗 Kiểm tra & Tải Giọng" và chọn 1 giọng, rồi quay lại tab "📝 Duyệt & Chapters".');
                addLog('⚠️ Chưa chọn Giọng đọc ElevenLabs.', 'warning');
                return;
            }
        }

        SessionStore.saveCurrentSession();

        if (reviewSessionPill) {
            reviewSessionPill.textContent = `✅ Đã duyệt (${approvedSegments.length} câu)`;
            reviewSessionPill.classList.add('approved');
        }
        setReviewTabBadge('hidden');
        showReviewModalAlert('');
        switchMainTab('run');

        if (!activeReviewSession.isStandalone && activeReviewSession.resolve) {
            const resolver = activeReviewSession.resolve;
            activeReviewSession.resolve = null;
            activeReviewSession.isStandalone = true;
            if (btnReopenReviewModal) btnReopenReviewModal.style.display = 'none';
            resolver({ action, approvedSegments });
        } else {
            // Phiên đã khôi phục hoặc người dùng quay lại Tab 2 sửa/sinh lẻ rồi cập nhật lại nhanh Timeline
            runStandalonePostReview(action, approvedSegments);
        }
    }

    function updateReviewViVisibilityUI() {
        if (reviewListContainer) {
            reviewListContainer.classList.toggle('hide-vi-ref', !showReviewViRef);
        }
        if (btnToggleReviewVi) {
            btnToggleReviewVi.classList.toggle('active', showReviewViRef);
            btnToggleReviewVi.setAttribute('aria-pressed', showReviewViRef ? 'true' : 'false');
            btnToggleReviewVi.textContent = showReviewViRef ? '🇻🇳 Hiện dịch VI' : '🇻🇳 Đang ẩn dịch VI';
        }
    }

    function openScriptReviewModal(segments, options = {}) {
        const isStandalone = Boolean(options && options.standalone);
        return new Promise((resolve) => {
            stopLineAudioPreview();

            const items = (segments || []).map((seg, idx) => {
                const startMs = Math.max(0, Math.round((seg.startSec || 0) * 1000));
                const endMs = Math.max(startMs + 500, Math.round((seg.endSec || (seg.startSec + 2.5)) * 1000));
                const tc = seg.timecode || `${msToTimeStr(startMs)} --> ${msToTimeStr(endMs)}`;
                return {
                    id: seg.id || (idx + 1),
                    startSec: startMs / 1000,
                    endSec: endMs / 1000,
                    startStr: msToTimeStr(startMs),
                    endStr: msToTimeStr(endMs),
                    timecode: tc,
                    visualAction: String(seg.visualAction || '').replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim(),
                    text: String(seg.text || '').replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim(),
                    viText: String(seg.viText || '').replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim(),
                    checked: seg.checked !== false,
                    audioHash: seg.audioHash || '',
                    cachedMp3Path: seg.cachedMp3Path || '',
                    actualStartSec: (typeof seg.actualStartSec === 'number' && !isNaN(seg.actualStartSec)) ? seg.actualStartSec : null,
                    actualEndSec: (typeof seg.actualEndSec === 'number' && !isNaN(seg.actualEndSec)) ? seg.actualEndSec : null,
                    actualDur: (typeof seg.actualDur === 'number' && !isNaN(seg.actualDur)) ? seg.actualDur : null
                };
            });

            activeReviewSession = { items, resolve: isStandalone ? null : resolve, isStandalone };

            if (reviewSubPillCount) {
                reviewSubPillCount.textContent = String(items.length);
            }

            if (reviewListContainer) {
                reviewListContainer.innerHTML = '';
                const frag = document.createDocumentFragment();

                items.forEach((item, idx) => {
                    const durSec = Math.max(0.1, item.endSec - item.startSec);

                    const card = document.createElement('div');
                    card.className = 'review-item';
                    if (!item.checked) card.classList.add('excluded');
                    card.setAttribute('data-idx', String(idx));

                    const cbWrap = document.createElement('label');
                    cbWrap.className = 'review-checkbox-wrap';
                    const cb = document.createElement('input');
                    cb.type = 'checkbox';
                    cb.className = 'review-checkbox';
                    cb.checked = item.checked;
                    cb.addEventListener('change', () => {
                        item.checked = cb.checked;
                        card.classList.toggle('excluded', !cb.checked);
                        showReviewModalAlert('');
                        updateReviewStats();
                        SessionStore.scheduleDebouncedSave();
                    });
                    cbWrap.appendChild(cb);

                    const content = document.createElement('div');
                    content.className = 'review-item-content';

                    const meta = document.createElement('div');
                    meta.className = 'review-item-meta';

                    const metaLeft = document.createElement('div');
                    metaLeft.className = 'review-meta-left';

                    const idBadge = document.createElement('span');
                    idBadge.className = 'review-id-badge';
                    idBadge.textContent = `#${item.id}`;

                    const tcSpan = document.createElement('span');
                    tcSpan.className = 'review-timecode';
                    tcSpan.textContent = `${item.startStr} → ${item.endStr}`;

                    const durSpan = document.createElement('span');
                    durSpan.className = 'review-duration';
                    durSpan.textContent = `${durSec.toFixed(1)}s`;

                    const tightBadge = document.createElement('span');
                    tightBadge.className = 'review-tight-badge';
                    tightBadge.textContent = '';

                    const excludedBadge = document.createElement('span');
                    excludedBadge.className = 'review-excluded-badge';
                    excludedBadge.textContent = 'Đã loại bỏ';

                    metaLeft.appendChild(idBadge);
                    metaLeft.appendChild(tcSpan);
                    metaLeft.appendChild(durSpan);
                    metaLeft.appendChild(tightBadge);
                    metaLeft.appendChild(excludedBadge);

                    // Nhóm thao tác nhanh ở góc phải tiêu đề thẻ: Badge cache + Nghe thử + Sinh lại câu này
                    const lineActions = document.createElement('div');
                    lineActions.className = 'review-line-actions';

                    const voiceBadge = document.createElement('span');
                    voiceBadge.className = 'review-voice-badge';

                    const playBtn = document.createElement('button');
                    playBtn.type = 'button';
                    playBtn.className = 'btn-play-line';
                    playBtn.textContent = '🔊 Nghe thử';
                    playBtn.title = 'Nghe thử file Voice đã sinh của câu này';
                    playBtn.addEventListener('click', () => playLineAudio(item, playBtn));

                    const regenBtn = document.createElement('button');
                    regenBtn.type = 'button';
                    regenBtn.className = 'btn-regen-line';
                    regenBtn.textContent = '🔄 Sinh lại câu này';
                    regenBtn.title = 'Gọi ElevenLabs sinh lại duy nhất câu tiếng Anh này (không ảnh hưởng các câu khác)';
                    regenBtn.addEventListener('click', () => regenerateSingleLine(item, idx, card));

                    lineActions.appendChild(voiceBadge);
                    lineActions.appendChild(playBtn);
                    lineActions.appendChild(regenBtn);

                    meta.appendChild(metaLeft);
                    meta.appendChild(lineActions);

                    // Dòng chú thích cảnh gốc từ Bước 1 đặt ngay trên ô Tiếng Anh để đối chiếu khớp Hình - Tiếng
                    const visualNote = document.createElement('div');
                    visualNote.className = 'review-visual-action';
                    visualNote.textContent = `👁️ Hình ảnh tại ${formatSecondsToMMSS(item.startSec)}: ${item.visualAction || '(Chưa có mô tả cảnh gốc từ Bước 1)'}`;

                    // Phía trên (Chính - Có thể sửa): Tiếng Anh cho Voice & Timeline
                    const enBlock = document.createElement('div');
                    enBlock.className = 'review-en-block';

                    const enLabel = document.createElement('span');
                    enLabel.className = 'review-lang-label en';
                    enLabel.textContent = '🇺🇸 EN • Voice & Timeline';

                    const ta = document.createElement('textarea');
                    ta.className = 'review-textarea';
                    ta.rows = 1;
                    ta.spellcheck = false;
                    ta.value = item.text;
                    ta.addEventListener('input', () => {
                        item.text = ta.value;
                        autoResizeTextarea(ta);
                        updateSingleReviewCardCacheUI(card, item);
                        updateReviewStats();
                        SessionStore.scheduleDebouncedSave();
                    });

                    enBlock.appendChild(enLabel);
                    enBlock.appendChild(ta);

                    // Phía dưới (Phụ - Chỉ đọc tham khảo): Bản dịch Tiếng Việt (tuyệt đối không xuất ra SRT / Voice)
                    const viBox = document.createElement('div');
                    viBox.className = 'review-vi-box';

                    const viLabel = document.createElement('span');
                    viLabel.className = 'review-lang-label vi';
                    viLabel.textContent = '🇻🇳 VI • Bản dịch tham khảo';

                    const viTextEl = document.createElement('div');
                    viTextEl.className = 'review-vi-text';
                    viTextEl.textContent = item.viText || '(Chưa có bản dịch tiếng Việt cho câu này)';

                    viBox.appendChild(viLabel);
                    viBox.appendChild(viTextEl);

                    content.appendChild(meta);
                    content.appendChild(visualNote);
                    content.appendChild(enBlock);
                    content.appendChild(viBox);

                    card.appendChild(cbWrap);
                    card.appendChild(content);
                    updateSingleReviewCardCacheUI(card, item);
                    frag.appendChild(card);
                });

                reviewListContainer.appendChild(frag);
            }

            updateReviewViVisibilityUI();
            showReviewModalAlert('');
            updateReviewStats();

            if (reviewEmptyState) reviewEmptyState.style.display = 'none';
            if (scriptReviewModal) scriptReviewModal.style.display = 'flex';
            if (reviewStickyFooter) reviewStickyFooter.style.display = 'flex';
            if (reviewSessionPill) {
                reviewSessionPill.textContent = isStandalone ? '📂 Phiên đã khôi phục' : '⏸️ Đang chờ duyệt';
                reviewSessionPill.classList.remove('approved');
            }
            if (btnReopenReviewModal) btnReopenReviewModal.style.display = isStandalone ? 'none' : 'inline-flex';
            setReviewTabBadge(isStandalone ? 'ready' : 'waiting', isStandalone ? '• Đã nạp' : '• Chờ duyệt');

            // Tự động chuyển sang Tab 2 (Duyệt & Chapters) để người dùng duyệt rộng rãi
            switchReviewSubTab('script');
            switchMainTab('review');
            const tabPanelReview = document.getElementById('tabPanelReview');
            if (tabPanelReview) tabPanelReview.scrollTop = 0;
            requestAnimationFrame(() => resizeAllReviewTextareas());

            if (isStandalone) {
                resolve({ action: 'standalone_opened', approvedSegments: [] });
            }
        });
    }

    function loadLastSavedSessionToReview() {
        if (isProcessing) {
            addLog("⚠️ Đang có tiến trình chạy, vui lòng đợi xong trước khi nạp phiên khác.", "warning");
            return;
        }
        const latestFile = SessionStore.findLatestSessionFile();
        const loaded = latestFile ? SessionStore.readSessionSummary(latestFile) : null;
        if (!loaded) {
            addLog("⚠️ Không tìm thấy phiên làm việc nào đã lưu trên ổ đĩa.", "warning");
            refreshLoadSessionButtonUI();
            return;
        }

        currentSessionState = loaded;
        latestVideoChapters = Array.isArray(loaded.chapters) ? loaded.chapters : [];
        latestTimelineOffsetSec = loaded.renderedViaPremiereDirect ? 0 : (Number(loaded.firstClipStartSec) || 0);
        latestSequenceDurationSec = Number(loaded.timelineCeilingSec || loaded.sequenceDurationSec) || 0;

        renderChaptersTab(latestVideoChapters, latestTimelineOffsetSec);

        const cachedCount = loaded.segments.filter(s => s && s.cachedMp3Path && fs && fs.existsSync(s.cachedMp3Path)).length;
        addLog(`📂 Đã khôi phục phiên "${loaded.sequenceName || loaded.baseName}" (${loaded.segments.length} câu, ${cachedCount} câu đã có sẵn Voice cache).`, "success");

        openScriptReviewModal(loaded.segments, { standalone: true });
    }

    function buildApprovedSrtFromSegments(approvedSegments) {
        const blocks = approvedSegments.map((seg, idx) => {
            const newIndex = idx + 1;
            const startMs = Math.max(0, Math.round((Number(seg.startSec) || 0) * 1000));
            const endMs = Math.max(startMs + 400, Math.round((Number(seg.endSec) || 0) * 1000));
            const tc = `${msToTimeStr(startMs)} --> ${msToTimeStr(endMs)}`;
            const cleanText = String(seg.text || '').replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim();
            return `${newIndex}\r\n${tc}\r\n${cleanText}`;
        });
        return blocks.join('\r\n\r\n') + '\r\n\r\n';
    }

    // ==========================================
    // PHẦN 3: SINH VOICE ELEVENLABS & ĐỒNG BỘ THỜI GIAN BẰNG FFMPEG
    // ==========================================
    function snapStabilityForV3(val) {
        const num = Number(val);
        if (isNaN(num)) return 0.5;
        if (num < 0.25) return 0.0;
        if (num < 0.75) return 0.5;
        return 1.0;
    }

    async function requestElevenLabsTtsLine(apiKey, voiceId, modelId, voiceSettings, text, previousText, nextText, outMp3Path) {
        const endpoint = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`;
        const maxRetries = 3;
        const modelMeta = elevenModelsMap.get(modelId);
        const modelNameLower = (modelMeta && modelMeta.name) ? modelMeta.name.toLowerCase() : '';
        const isV3Model = /(?:^|_)v3(?:$|_)/i.test(modelId) || /\bv3\b/i.test(modelNameLower);

        // payloadMode: 0 = Đầy đủ (voice_settings + context), 1 = Tinh gọn an toàn (chỉ stability + similarity_boost), 2 = Tối giản tuyệt đối (text + model_id)
        let payloadMode = 0;
        let lastError = null;

        for (let attempt = 1; attempt <= maxRetries; attempt++) {
            const rawStability = Number(voiceSettings.stability);
            const effectiveStability = isV3Model ? snapStabilityForV3(rawStability) : (isNaN(rawStability) ? 0.5 : rawStability);
            const effectiveSimilarity = isNaN(Number(voiceSettings.similarity_boost)) ? 0.75 : Number(voiceSettings.similarity_boost);

            let bodyObj;
            if (payloadMode === 0) {
                const settingsPayload = {
                    stability: effectiveStability,
                    similarity_boost: effectiveSimilarity,
                    style: Number(voiceSettings.style),
                    use_speaker_boost: Boolean(voiceSettings.use_speaker_boost)
                };
                if (typeof voiceSettings.speed === 'number' && !isNaN(voiceSettings.speed)) {
                    settingsPayload.speed = Number(voiceSettings.speed);
                }
                bodyObj = {
                    text: text,
                    model_id: modelId,
                    voice_settings: settingsPayload
                };
                if (previousText) bodyObj.previous_text = previousText;
                if (nextText) bodyObj.next_text = nextText;
            } else if (payloadMode === 1) {
                bodyObj = {
                    text: text,
                    model_id: modelId,
                    voice_settings: {
                        stability: isV3Model ? snapStabilityForV3(effectiveStability) : effectiveStability,
                        similarity_boost: effectiveSimilarity
                    }
                };
            } else {
                bodyObj = {
                    text: text,
                    model_id: modelId
                };
            }

            const payloadStr = JSON.stringify(bodyObj);

            try {
                const res = await makeHttpBinaryRequest(endpoint, {
                    method: 'POST',
                    headers: {
                        'xi-api-key': apiKey,
                        'Content-Type': 'application/json',
                        'Accept': 'audio/mpeg',
                        'Content-Length': Buffer.byteLength(payloadStr)
                    }
                }, payloadStr);

                if (res.statusCode >= 200 && res.statusCode < 300) {
                    if (!res.buffer || res.buffer.length < 256) {
                        throw new Error(`Dữ liệu MP3 trả về quá nhỏ (${res.buffer ? res.buffer.length : 0} bytes).`);
                    }
                    fs.writeFileSync(outMp3Path, res.buffer);
                    return outMp3Path;
                }

                const errBody = res.buffer ? res.buffer.toString('utf8').slice(0, 320) : '';

                // Cơ chế Fallback thông minh khi model mới (v3/v4) từ chối tham số mở rộng (HTTP 400 / 422)
                if ((res.statusCode === 400 || res.statusCode === 422) && payloadMode < 2) {
                    payloadMode++;
                    const modeDesc = payloadMode === 1 ? 'payload tinh gọn an toàn (chỉ giữ text, model_id, stability, similarity_boost)' : 'payload tối giản (text + model_id)';
                    addLog(`⚠️ ElevenLabs HTTP ${res.statusCode} trên model "${modelId}": ${errBody} ➔ Tự động gửi lại với ${modeDesc}...`, "warning");
                    attempt--;
                    continue;
                }

                if (res.statusCode === 429 || res.statusCode >= 500) {
                    lastError = new Error(`ElevenLabs HTTP ${res.statusCode}: ${errBody}`);
                    if (attempt < maxRetries) {
                        const waitMs = (attempt + 1) * 1500; // 3s -> 4.5s
                        addLog(`⚠️ ElevenLabs quá tải/Rate Limit (${res.statusCode}), tự động thử lại lần ${attempt + 1}/${maxRetries} sau ${(waitMs / 1000).toFixed(1)}s...`, "warning");
                        await sleep(waitMs);
                        continue;
                    }
                    throw lastError;
                }

                throw new Error(`ElevenLabs TTS lỗi (HTTP ${res.statusCode}): ${errBody}`);
            } catch (err) {
                lastError = err;
                const isRetryableNet = !String(err.message || '').includes('ElevenLabs TTS lỗi');
                if (attempt < maxRetries && isRetryableNet) {
                    const waitMs = (attempt + 1) * 1200; // ~2.4s -> 3.6s
                    await sleep(waitMs);
                } else {
                    throw err;
                }
            }
        }

        throw lastError || new Error("ElevenLabs TTS thất bại sau 3 lần thử.");
    }

    async function generateElevenLabsVoiceLines(approvedSegments, apiKey, voiceId, modelId, voiceSettings, sessionKey) {
        const ttsCacheDir = SessionStore.getTtsCacheDir(sessionKey || 'default_session');
        const totalLines = approvedSegments.length;
        const mp3Paths = new Array(totalLines);
        const CONCURRENCY = 2; // Batch Concurrency = 2 để ổn định & tránh Rate Limit 429

        let completedCount = 0;
        let cacheHitCount = 0;
        let newlyGeneratedCount = 0;
        let nextIndex = 0;
        let aborted = false;

        ProgressTracker.startStage('voice', `Đang sinh voice: 0/${totalLines} câu...`, `Sinh Voice 0/${totalLines} câu`);
        addLog(`🎙️ Bắt đầu sinh ${totalLines} câu Voice ElevenLabs với Smart Hash Cache (Model: ${modelId}, Concurrency: ${CONCURRENCY})...`, "step");

        const cleanTexts = approvedSegments.map(s => String(s.text || '').replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim());

        const syncSegmentCacheToReviewAndSession = (seg) => {
            if (activeReviewSession && Array.isArray(activeReviewSession.items)) {
                const matchIdx = activeReviewSession.items.findIndex(it => Number(it.id) === Number(seg.id));
                if (matchIdx !== -1) {
                    activeReviewSession.items[matchIdx].audioHash = seg.audioHash;
                    activeReviewSession.items[matchIdx].cachedMp3Path = seg.cachedMp3Path;
                    const cardEl = reviewListContainer ? reviewListContainer.querySelector(`.review-item[data-idx="${matchIdx}"]`) : null;
                    if (cardEl) updateSingleReviewCardCacheUI(cardEl, activeReviewSession.items[matchIdx]);
                }
            }
            SessionStore.saveCurrentSession();
        };

        const worker = async () => {
            while (nextIndex < totalLines && !aborted) {
                const i = nextIndex++;
                if (i >= totalLines) break;

                const seg = approvedSegments[i];
                const lineText = cleanTexts[i];
                const prevText = i > 0 ? cleanTexts[i - 1] : '';
                const nextText = i < totalLines - 1 ? cleanTexts[i + 1] : '';
                const currentHash = computeLineAudioHash(lineText, voiceId, modelId, voiceSettings);
                const cachedPath = seg.cachedMp3Path || path.join(ttsCacheDir, `line_${seg.id}.mp3`);

                // Smart Hash Cache: khớp 100% hash và tồn tại file trên ổ đĩa -> bỏ qua API (0 credit!)
                if (seg.cachedMp3Path && fs.existsSync(seg.cachedMp3Path) && fs.statSync(seg.cachedMp3Path).size >= 256 && seg.audioHash === currentHash) {
                    mp3Paths[i] = seg.cachedMp3Path;
                    cacheHitCount++;
                    completedCount++;
                    ProgressTracker.updateVoiceProgress(completedCount, totalLines);
                    addLog(`♻️ Câu #${seg.id}: Dùng lại Voice cache (0 credit)`, "dim");
                    continue;
                }

                const outMp3Path = path.join(ttsCacheDir, `line_${seg.id}.mp3`);

                try {
                    await requestElevenLabsTtsLine(apiKey, voiceId, modelId, voiceSettings, lineText, prevText, nextText, outMp3Path);
                    mp3Paths[i] = outMp3Path;
                    seg.cachedMp3Path = outMp3Path;
                    seg.audioHash = currentHash;
                    newlyGeneratedCount++;
                    completedCount++;
                    ProgressTracker.updateVoiceProgress(completedCount, totalLines);
                    syncSegmentCacheToReviewAndSession(seg);
                    addLog(`🔊 Đã sinh voice mới [${completedCount}/${totalLines}] (#${seg.id}): "${lineText.slice(0, 55)}${lineText.length > 55 ? '...' : ''}"`, "dim");
                } catch (err) {
                    aborted = true;
                    throw new Error(`Lỗi sinh voice câu #${seg.id} (${i + 1}/${totalLines}): ${err.message}`);
                }
            }
        };

        const workers = Array.from({ length: Math.min(CONCURRENCY, totalLines) }, () => worker());
        const settled = await Promise.allSettled(workers);
        const failed = settled.find(s => s.status === 'rejected');
        if (failed) {
            throw failed.reason;
        }

        if (activeReviewSession) updateReviewStats();
        addLog(`✅ Hoàn tất chuẩn bị Voice: ${cacheHitCount} câu dùng lại cache (0 credit) | ${newlyGeneratedCount} câu sinh mới từ ElevenLabs.`, "success");
        return mp3Paths;
    }

    function writeWavPcmHeader(buffer, dataSize, sampleRate = 48000, channels = 2, bitsPerSample = 16) {
        const blockAlign = channels * (bitsPerSample / 8); // 4 bytes
        const byteRate = sampleRate * blockAlign;          // 192000 bytes/s

        buffer.write('RIFF', 0, 4, 'ascii');
        buffer.writeUInt32LE(36 + dataSize, 4);
        buffer.write('WAVE', 8, 4, 'ascii');
        buffer.write('fmt ', 12, 4, 'ascii');
        buffer.writeUInt32LE(16, 16);             // PCM Subchunk1Size
        buffer.writeUInt16LE(1, 20);              // AudioFormat = 1 (PCM)
        buffer.writeUInt16LE(channels, 22);       // NumChannels = 2 (Stereo)
        buffer.writeUInt32LE(sampleRate, 24);     // SampleRate = 48000Hz
        buffer.writeUInt32LE(byteRate, 28);       // ByteRate = 192000
        buffer.writeUInt16LE(blockAlign, 32);     // BlockAlign = 4
        buffer.writeUInt16LE(bitsPerSample, 34);  // BitsPerSample = 16
        buffer.write('data', 36, 4, 'ascii');
        buffer.writeUInt32LE(dataSize, 40);
    }

    async function buildSyncedVoiceoverWav(approvedSegments, mp3Paths, outputWavPath, sessionKey) {
        const ttsCacheDir = SessionStore.getTtsCacheDir(sessionKey || 'default_session');
        const TARGET_SAMPLE_RATE = 48000;
        const CHANNELS = 2;
        const BITS_PER_SAMPLE = 16;
        const BYTES_PER_FRAME = CHANNELS * (BITS_PER_SAMPLE / 8); // 4 bytes per stereo 16-bit frame
        const MIN_GAP_SEC = 0.25; // Bắt buộc tối thiểu 250ms khoảng lặng sạch giữa 2 câu voice liên tiếp
        const MIN_GAP_FRAMES = Math.round(MIN_GAP_SEC * TARGET_SAMPLE_RATE); // 12000 frames
        const MAX_ATEMPO = 1.12; // Trần tốc độ tối đa 1.12x (giữ giọng trầm ấm tự nhiên 65+)
        const TAIL_PADDING_FRAMES = 24000; // 0.5s đệm cuối

        addLog(`🎛️ Đang giải mã PCM 48kHz & xếp giọng Chống Đè Tuyệt Đối (Zero-Overlap Cursor Guard | trần atempo ≤ 1.12x | đệm sạch ≥ 250ms) cho ${approvedSegments.length} đoạn voice...`, "info");

        const pcmItems = [];
        let compressedCount = 0;
        let shiftedCount = 0;
        let cursorSec = 0;
        let cursorEndFrame = 0;

        // Bước 1: Duyệt tuần tự từng câu với Zero-Overlap Cursor Guard + trần atempo <= 1.12x
        for (let i = 0; i < approvedSegments.length; i++) {
            const seg = approvedSegments[i];
            const mp3Path = mp3Paths[i];
            const origStartSec = Math.max(0, Number(seg.startSec) || 0);

            // Quy tắc 2 (Zero-Overlap Cursor Guard):
            // actualStartSec = Math.max(seg.startSec, cursorSec + 0.25) cho mọi câu sau câu đầu tiên
            let actualStartSec = (i === 0)
                ? origStartSec
                : Math.max(origStartSec, cursorSec + MIN_GAP_SEC);

            let startFrame = Math.max(0, Math.round(actualStartSec * TARGET_SAMPLE_RATE));
            if (i > 0 && startFrame < cursorEndFrame + MIN_GAP_FRAMES) {
                startFrame = cursorEndFrame + MIN_GAP_FRAMES;
            }
            actualStartSec = startFrame / TARGET_SAMPLE_RATE;

            const actualDur = await getActualVideoDurationSec(mp3Path);

            // Quy tắc 1 (Giới hạn trần atempo tối đa 1.12x):
            // Chỉ co tốc độ nhẹ tối đa 1.12x nếu câu hơi dư so với khoảng trống tới câu kế tiếp
            let tempo = 1.0;
            if (i < approvedSegments.length - 1 && actualDur > 0) {
                const nextScheduledStart = Math.max(0, Number(approvedSegments[i + 1].startSec) || 0);
                const allowedWindow = (nextScheduledStart - MIN_GAP_SEC) - actualStartSec;
                if (allowedWindow > 0.3 && actualDur > allowedWindow) {
                    tempo = Math.min(actualDur / allowedWindow, MAX_ATEMPO);
                    if (tempo > 1.005) {
                        compressedCount++;
                        addLog(`⏩ Câu #${seg.id}: Voice dài ${actualDur.toFixed(2)}s > khung trống ${allowedWindow.toFixed(2)}s ➔ co nhẹ atempo=${tempo.toFixed(3)} (trần 1.12x)`, "dim");
                    }
                }
            }

            // Lưu giữ line_${seg.id}.pcm trong tts_cache (KHÔNG xóa file .mp3 trong tts_cache để phục vụ nghe thử & tái sinh lẻ)
            const pcmPath = path.join(ttsCacheDir, `line_${seg.id}.pcm`);

            const decodeArgs = ['-y', '-i', mp3Path];
            if (tempo > 1.005) {
                decodeArgs.push('-af', `atempo=${tempo.toFixed(3)}`);
            }
            decodeArgs.push('-ar', String(TARGET_SAMPLE_RATE), '-ac', String(CHANNELS), '-f', 's16le', pcmPath);

            await runFfmpegCommand(decodeArgs);

            if (!fs.existsSync(pcmPath)) {
                throw new Error(`Không giải mã được file PCM cho câu #${seg.id}.`);
            }

            const pcmBuf = fs.readFileSync(pcmPath);
            const lineFrames = Math.floor(pcmBuf.length / BYTES_PER_FRAME);
            const finalSpokenDur = lineFrames / TARGET_SAMPLE_RATE;
            const endFrame = startFrame + lineFrames;
            const actualEndSec = actualStartSec + finalSpokenDur;

            if (actualStartSec > origStartSec + 0.3) {
                shiftedCount++;
                addLog(`↔️ Câu #${seg.id} tự dịch nhẹ sang ${actualStartSec.toFixed(2)}s để tránh đè lên câu trước`, "warning");
            }

            // Cập nhật con trỏ kết thúc cho câu kế tiếp
            cursorSec = actualEndSec;
            cursorEndFrame = endFrame;

            // Quy tắc 3: Đồng bộ ngược 100% mốc thời gian thực tế của approvedSegments[i] + lưu actualStartSec/actualEndSec/actualDur
            const syncStartMs = Math.max(0, Math.round(actualStartSec * 1000));
            const syncEndMs = Math.max(syncStartMs + 400, Math.round(actualEndSec * 1000));
            seg.actualStartSec = actualStartSec;
            seg.actualEndSec = actualEndSec;
            seg.actualDur = finalSpokenDur;
            seg.startSec = syncStartMs / 1000;
            seg.endSec = syncEndMs / 1000;
            seg.timecode = `${msToTimeStr(syncStartMs)} --> ${msToTimeStr(syncEndMs)}`;

            pcmItems.push({
                id: seg.id,
                startFrame: startFrame,
                lineFrames: lineFrames,
                pcmBuf: pcmBuf
            });
        }

        // Bước 2: Tạo Buffer WAV chuẩn 44-byte RIFF/WAVE Header + PCM 16-bit 48kHz Stereo
        const maxEndFrame = cursorEndFrame;
        const totalFrames = maxEndFrame + TAIL_PADDING_FRAMES;
        const dataSize = totalFrames * BYTES_PER_FRAME;
        const wavBuffer = Buffer.alloc(44 + dataSize); // Điền sẵn 0 = khoảng lặng sạch

        writeWavPcmHeader(wavBuffer, dataSize, TARGET_SAMPLE_RATE, CHANNELS, BITS_PER_SAMPLE);

        // Bước 3: Ghi trực tiếp từng đoạn PCM rời rạc vào buffer WAV (KHÔNG cộng dồn chồng giọng)
        for (const item of pcmItems) {
            const baseByteOffset = 44 + item.startFrame * BYTES_PER_FRAME;
            const validByteLen = item.lineFrames * BYTES_PER_FRAME;
            item.pcmBuf.copy(wavBuffer, baseByteOffset, 0, validByteLen);
        }

        fs.writeFileSync(outputWavPath, wavBuffer);

        if (!fs.existsSync(outputWavPath) || fs.statSync(outputWavPath).size < 1024) {
            throw new Error("Không tạo được file WAV Voiceover hợp lệ.");
        }

        const wavSize = fs.statSync(outputWavPath).size;
        const wavDur = totalFrames / TARGET_SAMPLE_RATE;
        addLog(`✅ Đã ghép Voiceover WAV thô chuẩn Premiere Pro (PCM 16-bit, 48kHz, Stereo | ${formatBytes(wavSize)} | ${formatSecondsToMMSS(wavDur)} | Co nhẹ ≤1.12x: ${compressedCount} câu | Tự dịch chống đè: ${shiftedCount} câu)`, "success");

        return outputWavPath;
    }

    /**
     * PHẦN 3: Mastering Giọng đọc chuẩn YouTube (-15 LUFS) bằng FFmpeg đơn tuyến (-af, tương thích 100% FFmpeg 8.x/9.x)
     * Bắt buộc ép lại -ar 48000 -ac 2 -c:a pcm_s16le phía sau loudnorm để tránh upsample 192kHz & không trôi thời lượng.
     */
    async function masterVoiceoverWav(rawWavPath, finalMasteredWavPath) {
        const masterFilter = 'highpass=f=80,equalizer=f=220:t=q:w=1.2:g=1.5,acompressor=threshold=-18dB:ratio=2.5:attack=15:release=180:makeup=2dB,alimiter=limit=0.95:attack=5:release=50,loudnorm=I=-15:TP=-1.5:LRA=11';
        const args = [
            '-y',
            '-i', rawWavPath,
            '-af', masterFilter,
            '-ar', '48000',
            '-ac', '2',
            '-c:a', 'pcm_s16le',
            finalMasteredWavPath
        ];

        try {
            addLog("✨ Đang chạy Mastering giọng đọc chuẩn YouTube (-15 LUFS, 48kHz PCM)...", "info");
            await runFfmpegCommand(args);

            if (!fs.existsSync(finalMasteredWavPath) || fs.statSync(finalMasteredWavPath).size < 1024) {
                throw new Error("File WAV sau Mastering rỗng hoặc không hợp lệ.");
            }

            // Xóa file rawWavPath trung gian sau khi Mastering thành công
            if (rawWavPath !== finalMasteredWavPath) {
                try { if (fs.existsSync(rawWavPath)) fs.unlinkSync(rawWavPath); } catch (eDel) {}
            }

            const masteredSize = fs.statSync(finalMasteredWavPath).size;
            addLog(`✨ Đã Mastering Voiceover chuẩn YouTube (-15 LUFS, 48kHz PCM | ${formatBytes(masteredSize)}): ${finalMasteredWavPath}`, "success");
            return finalMasteredWavPath;
        } catch (err) {
            const errDetail = String((err && err.message) || err).trim();
            addLog(`⚠️ Lỗi Mastering FFmpeg (tự động fallback dùng WAV thô để không gián đoạn Timeline): ${errDetail}`, "warning");
            return rawWavPath;
        }
    }

    /**
     * PHẦN 4: Thuật toán gộp vùng Auto-Ducking & gọi ExtendScript chấm Keyframe trên Track A1
     */
    function buildDuckingRanges(segments, timelineOffsetSec = 0, fadeSec = 0.30) {
        const offset = Math.max(0, Number(timelineOffsetSec) || 0);
        const safeFade = Math.max(0.05, Number(fadeSec) || 0.30);
        const mergeGapThreshold = safeFade * 2 + 0.4;

        const rawRanges = [];
        for (const seg of (segments || [])) {
            if (!seg) continue;
            const s = (typeof seg.actualStartSec === 'number' && !isNaN(seg.actualStartSec))
                ? seg.actualStartSec
                : Number(seg.startSec);
            const e = (typeof seg.actualEndSec === 'number' && !isNaN(seg.actualEndSec))
                ? seg.actualEndSec
                : Number(seg.endSec);
            if (isNaN(s) || isNaN(e) || e <= s) continue;
            rawRanges.push({
                start: Math.round((s + offset) * 1000) / 1000,
                end: Math.round((e + offset) * 1000) / 1000
            });
        }

        if (rawRanges.length === 0) return [];
        rawRanges.sort((a, b) => a.start - b.start);

        const merged = [{ start: rawRanges[0].start, end: rawRanges[0].end }];
        for (let i = 1; i < rawRanges.length; i++) {
            const prev = merged[merged.length - 1];
            const curr = rawRanges[i];
            if (curr.start - prev.end < mergeGapThreshold) {
                prev.end = Math.max(prev.end, curr.end);
            } else {
                merged.push({ start: curr.start, end: curr.end });
            }
        }
        return merged;
    }

    async function runAutoDuckingOnTrackA1(segments, timelineOffsetSec, duckDb, fadeSec, isReapply = false) {
        const mergedRanges = buildDuckingRanges(segments, timelineOffsetSec, fadeSec);
        if (mergedRanges.length === 0) {
            return { success: false, skipped: true, message: "Không có vùng Voiceover hợp lệ để áp dụng Auto-Ducking." };
        }

        const payload = {
            ranges: mergedRanges,
            duckDb: Number(duckDb) || -14,
            fadeSec: Math.max(0.05, Number(fadeSec) || 0.30),
            targetTrackIndex: 0,
            isReapply: Boolean(isReapply)
        };
        const payloadEscaped = JSON.stringify(payload).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
        const res = await callExtendScript(`applyAutoDuckingToTrackA1("${payloadEscaped}")`);
        return res;
    }

    async function reapplyAutoDuckingStandalone() {
        if (isProcessing) {
            addLog("⚠️ Đang có tiến trình chạy, vui lòng đợi xong trước khi áp dụng lại Auto-Ducking.", "warning");
            return;
        }
        saveSettings();
        const postCfg = getPostAudioSettings();

        let sourceSegs = [];
        let timelineOffsetSec = latestTimelineOffsetSec || 0;

        if (currentSessionState && Array.isArray(currentSessionState.segments) && currentSessionState.segments.length > 0) {
            const checkedWithActual = currentSessionState.segments.filter(s => s && s.checked !== false && typeof s.actualStartSec === 'number' && typeof s.actualEndSec === 'number');
            sourceSegs = checkedWithActual.length > 0
                ? checkedWithActual
                : currentSessionState.segments.filter(s => s && s.checked !== false);
            timelineOffsetSec = currentSessionState.renderedViaPremiereDirect ? 0 : (Number(currentSessionState.firstClipStartSec) || 0);
        } else if (activeReviewSession && Array.isArray(activeReviewSession.items)) {
            sourceSegs = activeReviewSession.items.filter(s => s && s.checked);
        }

        if (sourceSegs.length === 0) {
            addLog("⚠️ Chưa có phiên làm việc nào để áp dụng Auto-Ducking A1. Hãy chạy quy trình hoặc bấm '📂 Nạp phiên gần nhất'.", "warning");
            if (duckReapplyHint) duckReapplyHint.textContent = '⚠️ Chưa có dữ liệu phiên hiện tại — hãy chạy quy trình hoặc Nạp phiên gần nhất.';
            return;
        }

        if (btnReapplyAutoDucking) {
            btnReapplyAutoDucking.disabled = true;
            btnReapplyAutoDucking.textContent = '⏳ Đang chấm Keyframe A1...';
        }

        try {
            const res = await runAutoDuckingOnTrackA1(sourceSegs, timelineOffsetSec, postCfg.duckDb, postCfg.fadeSec, true);
            if (res && res.success) {
                addLog(`🔉 ${res.message}`, "success");
                if (duckReapplyHint) {
                    duckReapplyHint.textContent = `✅ Đã áp dụng ${postCfg.duckDb} dB (fade ${postCfg.fadeSec.toFixed(2)}s) lên ${res.duckedClipsCount} clip A1 (${res.mergedRegionsCount} vùng, ${res.totalKeyframesAdded} keyframes).`;
                }
            } else {
                const msg = (res && (res.error || res.message)) || 'Lỗi không xác định';
                addLog(`⚠️ Không thể áp dụng lại Auto-Ducking A1: ${msg}`, "warning");
                if (duckReapplyHint) duckReapplyHint.textContent = `⚠️ ${msg}`;
            }
        } catch (err) {
            addLog(`❌ Lỗi áp dụng lại Auto-Ducking A1: ${err.message}`, "error");
            if (duckReapplyHint) duckReapplyHint.textContent = `❌ ${err.message}`;
        } finally {
            if (btnReapplyAutoDucking) {
                btnReapplyAutoDucking.disabled = false;
                btnReapplyAutoDucking.textContent = '🔉 Áp dụng lại Auto-Ducking A1';
            }
        }
    }

    /**
     * Luồng Hậu duyệt dùng chung cho cả:
     * (A) Quy trình chính startWorkflow() sau khi người dùng duyệt ở Tab 2
     * (B) Phiên khôi phục từ '📂 Nạp phiên gần nhất' hoặc cập nhật nhanh sau khi sinh lẻ/sửa chữ ở Tab 2
     */
    async function executePostReviewPipeline(reviewDecision, ctx) {
        const shouldAutoInsert = autoInsertTimeline ? autoInsertTimeline.checked : true;
        const currentInsertMode = insertMode ? insertMode.value : 'caption_track';
        const styleOptions = {
            font: (subFont ? subFont.value.trim() : '') || 'Arial-BoldMT',
            size: parseInt(subSize ? subSize.value : '65') || 65,
            color: (subColor ? subColor.value : '#FFFFFF') || '#FFFFFF',
            strokeColor: (subStrokeColor ? subStrokeColor.value : '#000000') || '#000000',
            strokeWidth: parseInt(subStrokeWidth ? subStrokeWidth.value : '8') || 8,
            posY: parseInt(subPosY ? subPosY.value : '85') || 85,
            maxChars: parseInt(maxCharsPerLine ? maxCharsPerLine.value : '42') || 42
        };
        const postAudioCfg = getPostAudioSettings();

        const timelineCeilingSec = Number(ctx.timelineCeilingSec || ctx.sequenceDurationSec) || 0;
        const effectiveTimelineInsertStartSec = ctx.renderedViaPremiereDirect ? 0 : (Number(ctx.firstClipStartSec) || 0);
        const videoChapters = Array.isArray(ctx.chapters) ? ctx.chapters : [];
        const seqSettings = ctx.seqSettings || { width: 1920, height: 1080, fps: 29.97, timebase: 30 };
        const originalDir = (ctx.outputDir && fs.existsSync(ctx.outputDir)) ? ctx.outputDir : getSafeWorkDir();
        const baseName = ctx.baseName || 'ActionSub_Sequence';
        const sessionKey = ctx.sessionKey || SessionStore.sanitizeSessionKey(ctx.sequenceName || baseName);
        const totalBeforeReview = Number(ctx.totalBeforeReview) || reviewDecision.approvedSegments.length;

        const approvedSegments = clampSegmentsToSequenceDuration(reviewDecision.approvedSegments, timelineCeilingSec);
        const removedCount = Math.max(0, totalBeforeReview - approvedSegments.length);
        addLog(`✅ Bạn đã duyệt ${approvedSegments.length}/${totalBeforeReview} câu thoại${removedCount > 0 ? ` (đã loại bỏ ${removedCount} câu)` : ''}.`, "success");

        const runTimestamp = Date.now();

        if (videoChapters.length > 0) {
            const chaptersFilePath = path.join(originalDir, `${baseName}_chapters_${runTimestamp}.txt`);
            fs.writeFileSync(chaptersFilePath, formatChaptersTextFile(videoChapters), 'utf-8');
            addLog(`📑 Đã lưu file Chapters tại: ${chaptersFilePath}`, "info");
        }

        // ----------------------------------------------------
        // CHẶNG 6B: SINH VOICE (SMART HASH CACHE) -> GHÉP WAV PCM -> MASTERING -15 LUFS
        // ----------------------------------------------------
        let finalVoiceWavPath = '';
        if (reviewDecision.action === 'approve_voice') {
            setProcessingState(true, '🎙️ Đang sinh & đồng bộ Voice...');
            const hasFfmpegForVoice = await checkFfmpegAvailable();
            if (!hasFfmpegForVoice) {
                throw new Error("Không tìm thấy FFmpeg trên hệ thống để ghép và đồng bộ file Voiceover WAV.");
            }

            const elevenApiKey = elevenApiKeyInput ? elevenApiKeyInput.value.trim() : '';
            const selectedVoiceId = elevenVoiceIdSelect ? elevenVoiceIdSelect.value : '';
            const selectedElevenModel = (elevenModelIdSelect && elevenModelIdSelect.value) ? elevenModelIdSelect.value : 'eleven_v4';
            const voiceSettings = getElevenVoiceSettings();
            saveSettings();

            const mp3Paths = await generateElevenLabsVoiceLines(
                approvedSegments,
                elevenApiKey,
                selectedVoiceId,
                selectedElevenModel,
                voiceSettings,
                sessionKey
            );

            ProgressTracker.startStage('voice', 'Đang đồng bộ & trộn file Voiceover WAV (48kHz PCM)...', 'Đang trộn WAV...');
            const rawWavPath = postAudioCfg.enableMastering
                ? path.join(originalDir, `${baseName}_voiceover_raw_${runTimestamp}.wav`)
                : path.join(originalDir, `${baseName}_voiceover_${runTimestamp}.wav`);

            await buildSyncedVoiceoverWav(approvedSegments, mp3Paths, rawWavPath, sessionKey);

            // Đồng bộ actualStartSec/actualEndSec/actualDur ngược lại vào activeReviewSession & currentSessionState
            if (activeReviewSession && Array.isArray(activeReviewSession.items)) {
                for (const seg of approvedSegments) {
                    const match = activeReviewSession.items.find(it => Number(it.id) === Number(seg.id));
                    if (match) {
                        match.actualStartSec = seg.actualStartSec;
                        match.actualEndSec = seg.actualEndSec;
                        match.actualDur = seg.actualDur;
                        match.audioHash = seg.audioHash;
                        match.cachedMp3Path = seg.cachedMp3Path;
                    }
                }
            }

            if (postAudioCfg.enableMastering) {
                ProgressTracker.startStage('voice', 'Đang Mastering Voiceover chuẩn YouTube (-15 LUFS)...', 'Mastering -15 LUFS...');
                const masteredOutPath = path.join(originalDir, `${baseName}_voiceover_${runTimestamp}.wav`);
                finalVoiceWavPath = await masterVoiceoverWav(rawWavPath, masteredOutPath);
            } else {
                finalVoiceWavPath = rawWavPath;
            }

            ProgressTracker.completeStage('voice', postAudioCfg.enableMastering ? `${approvedSegments.length} câu (-15 LUFS)` : `${approvedSegments.length} câu WAV`);
            loadElevenLabsData(true).catch(() => {});
        } else {
            ProgressTracker.completeStage('voice', 'Bỏ qua Voice');
            addLog("⏭️ Đã bỏ qua bước sinh Voice theo lựa chọn của bạn — tiến hành chèn Sub & Chapters lên Timeline.", "info");
        }

        // Ghi file .SRT (và .XML nếu chọn Graphic Track) SAU KHI buildSyncedVoiceoverWav đã đồng bộ ngược mốc WAV thực tế
        const approvedRawSrt = buildApprovedSrtFromSegments(approvedSegments);
        const colorTag = (currentInsertMode === 'caption_track' && styleOptions.color !== '#ffffff') ? styleOptions.color : '';
        const finalSrt = formatSubtitleText(approvedRawSrt, styleOptions.maxChars, colorTag);

        const srtFileName = `${baseName}_sub_${runTimestamp}.srt`;
        const finalSrtPath = path.join(originalDir, srtFileName);
        fs.writeFileSync(finalSrtPath, finalSrt, 'utf-8');
        addLog(
            finalVoiceWavPath
                ? `📄 Đã đồng bộ ngược 100% file SRT theo mốc Voiceover WAV thực tế (${approvedSegments.length} câu) tại: ${finalSrtPath}`
                : `📄 Đã lưu file SRT đã duyệt (${approvedSegments.length} câu) tại: ${finalSrtPath}`,
            "success"
        );

        let finalXmlPath = '';
        if (currentInsertMode === 'xml_graphic_track') {
            const xmlContent = generateStyledXMLFromSRT(finalSrt, styleOptions, seqSettings, runTimestamp);
            const xmlFileName = `${baseName}_sub_${runTimestamp}.xml`;
            finalXmlPath = path.join(originalDir, xmlFileName);
            fs.writeFileSync(finalXmlPath, xmlContent, 'utf-8');
            addLog(`Đã tạo file Graphic XML tại: ${finalXmlPath}`, "success");
        }

        // ----------------------------------------------------
        // CHẶNG 7: ĐỒNG BỘ CHÈN TIMELINE (SRT + CHAPTER MARKERS + VOICEOVER WAV + AUTO-DUCKING A1)
        // ----------------------------------------------------
        setProcessingState(true, '🎬 Đang chèn lên Timeline...');
        ProgressTracker.startStage('timeline', 'Đang chạy: Đồng bộ Sub + Chapters + Voice + Duck A1 lên Timeline...');

        let voiceTrackName = '';
        let chaptersInsertedCount = 0;
        let duckingApplied = false;

        if (shouldAutoInsert) {
            // 7.1 Chèn SRT / Graphic Track
            const escapedSrtPath = finalSrtPath.replace(/\\/g, '\\\\');
            const escapedXmlPath = finalXmlPath ? finalXmlPath.replace(/\\/g, '\\\\') : '';
            const styleJsonStr = JSON.stringify(styleOptions).replace(/\\/g, '\\\\').replace(/"/g, '\\"');

            const insertRes = await callExtendScript(
                `importAndInsertToTimeline("${escapedSrtPath}", "${escapedXmlPath}", "${currentInsertMode}", "${styleJsonStr}", "${runTimestamp}", ${effectiveTimelineInsertStartSec})`
            );

            if (insertRes.success) {
                addLog(`🎉 ${insertRes.message}`, "success");
            } else {
                addLog(`⚠️ ${insertRes.error || insertRes.message}`, "warning");
            }

            // 7.2 Chèn Chapter Markers
            if (videoChapters.length > 0) {
                const chaptersJsonEscaped = JSON.stringify(videoChapters).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
                const chRes = await callExtendScript(
                    `insertChapterMarkersToTimeline("${chaptersJsonEscaped}", ${effectiveTimelineInsertStartSec})`
                );
                if (chRes && chRes.success) {
                    chaptersInsertedCount = Number(chRes.insertedCount) || videoChapters.length;
                    addLog(`📑 ${chRes.message}`, "success");
                } else if (chRes) {
                    addLog(`⚠️ Không thể chèn Chapter Markers: ${chRes.error || chRes.message}`, "warning");
                }
            }

            // 7.3 Chèn Voiceover WAV lên Track Audio trống (A2+)
            if (finalVoiceWavPath && fs.existsSync(finalVoiceWavPath)) {
                const escapedWavPath = finalVoiceWavPath.replace(/\\/g, '\\\\');
                const voiceRes = await callExtendScript(
                    `insertVoiceoverToTimeline("${escapedWavPath}", ${effectiveTimelineInsertStartSec})`
                );
                if (voiceRes && voiceRes.success) {
                    voiceTrackName = voiceRes.trackName || 'A2';
                    addLog(`🎙️ ${voiceRes.message}`, "success");
                } else if (voiceRes) {
                    addLog(`⚠️ Không thể chèn Voiceover vào Timeline: ${voiceRes.error || voiceRes.message}`, "warning");
                }

                // 7.4 Auto-Ducking Track A1 tự động theo mốc actualStartSec / actualEndSec đã gộp vùng
                if (postAudioCfg.enableDucking) {
                    addLog(`🔉 Đang chạy Auto-Ducking Track A1 (${postAudioCfg.duckDb} dB, fade ${postAudioCfg.fadeSec.toFixed(2)}s)...`, "info");
                    try {
                        const duckRes = await runAutoDuckingOnTrackA1(
                            approvedSegments,
                            effectiveTimelineInsertStartSec,
                            postAudioCfg.duckDb,
                            postAudioCfg.fadeSec,
                            false
                        );
                        if (duckRes && duckRes.success) {
                            duckingApplied = true;
                            addLog(`🔉 ${duckRes.message}`, "success");
                        } else if (duckRes) {
                            addLog(`⚠️ Auto-Ducking A1: ${duckRes.error || duckRes.message}`, "warning");
                        }
                    } catch (duckErr) {
                        addLog(`⚠️ Lỗi Auto-Ducking A1 (vẫn giữ nguyên Voice & SRT trên Timeline): ${duckErr.message}`, "warning");
                    }
                }
            }
        } else {
            addLog("Chế độ tự động chèn Timeline đang tắt. Bạn có thể kéo file .srt và .wav vào Premiere thủ công.", "info");
        }

        // Lưu phiên làm việc lần thứ 4 (sau khi ghép WAV, Mastering & chèn Timeline hoàn tất)
        if (currentSessionState) {
            currentSessionState.lastWavPath = finalVoiceWavPath || currentSessionState.lastWavPath || '';
            currentSessionState.lastSrtPath = finalSrtPath;
            SessionStore.saveCurrentSession();
        }

        let timelineDoneLabel = 'Đã lưu SRT';
        if (shouldAutoInsert) {
            const parts = ['Sub'];
            if (chaptersInsertedCount > 0 || videoChapters.length > 0) parts.push('Chapters');
            if (finalVoiceWavPath) parts.push(`Voice ${voiceTrackName || 'A2'}`);
            if (duckingApplied) parts.push('Duck A1');
            timelineDoneLabel = parts.join(' + ');
        }

        ProgressTracker.completeStage('timeline', timelineDoneLabel);
        const doneSummary = finalVoiceWavPath
            ? `Hoàn tất toàn bộ (${approvedSegments.length} câu Sub + ${videoChapters.length} Chapters + Voice ${voiceTrackName || 'A2'}${duckingApplied ? ' + Duck A1' : ''})!`
            : `Hoàn tất toàn bộ (${approvedSegments.length} câu Sub + ${videoChapters.length} Chapters)!`;
        ProgressTracker.finishAll(true, doneSummary);
        setProgress(100);
    }

    async function runStandalonePostReview(action, approvedSegments) {
        if (isProcessing) return;
        setProcessingState(true, '🎙️ Đang cập nhật Voice & Timeline...');
        stopVoicePreview();
        stopLineAudioPreview();

        try {
            ProgressTracker.reset();
            ProgressTracker.completeStage('proxy', 'Từ phiên lưu');
            ProgressTracker.completeStage('segment', 'Từ phiên lưu');
            ProgressTracker.completeStage('step1', 'Từ phiên lưu');
            ProgressTracker.completeStage('step2', `${activeReviewSession ? activeReviewSession.items.length : approvedSegments.length} câu`);
            ProgressTracker.completeStage('step3', `Chapters (${latestVideoChapters.length})`);

            const ctx = currentSessionState ? {
                ...currentSessionState,
                totalBeforeReview: activeReviewSession ? activeReviewSession.items.length : approvedSegments.length
            } : {
                sessionKey: 'restored_session',
                sequenceName: 'ActionSub_Sequence',
                baseName: 'ActionSub_Sequence',
                outputDir: getSafeWorkDir(),
                sequenceDurationSec: latestSequenceDurationSec,
                timelineCeilingSec: latestSequenceDurationSec,
                firstClipStartSec: latestTimelineOffsetSec,
                renderedViaPremiereDirect: latestTimelineOffsetSec === 0,
                chapters: latestVideoChapters,
                seqSettings: { width: 1920, height: 1080, fps: 29.97, timebase: 30 },
                totalBeforeReview: approvedSegments.length
            };

            await executePostReviewPipeline({ action, approvedSegments }, ctx);
        } catch (err) {
            console.error("Standalone post-review error:", err);
            ProgressTracker.finishAll(false, `Lỗi: ${err.message}`);
            addLog(`❌ LỖI: ${err.message}`, "error");
        } finally {
            setProcessingState(false);
        }
    }

    // ==========================================
    // MAIN WORKFLOW ORCHESTRATION (7 CHẶNG: PROXY -> CHUNK -> B1 -> B2 -> B3 CHAPTERS -> DUYỆT & VOICE -> TIMELINE)
    // ==========================================
    async function startWorkflow() {
        const apiKey = apiKeyInput.value.trim();
        if (!apiKey) {
            addLog("Lỗi: Vui lòng nhập Google Gemini API Key!", "error");
            switchMainTab('settings');
            apiKeyInput.focus();
            return;
        }

        switchMainTab('run');

        const selectedLanguage = targetLanguageSelect.value === 'custom'
            ? (customLanguageInput.value.trim() || 'Tiếng Việt')
            : targetLanguageSelect.value;

        const currentPersona = personaModeSelect ? personaModeSelect.value : 'standard';
        const storyContextValue = storyContextInput ? storyContextInput.value.trim() : '';
        const defaultPromptForMode = (currentPersona === 'us_senior_diy') ? US_SENIOR_DIY_SYSTEM_PROMPT : DEFAULT_SYSTEM_PROMPT;
        const systemPrompt = systemPromptInput.value.trim() || defaultPromptForMode;
        const useFfmpeg = enableFfmpegCheckbox.checked;
        const primaryModel = resolvePrimaryModel(modelNameInput ? modelNameInput.value : 'gemini-3.8-flash');

        const shouldAutoInsert = autoInsertTimeline ? autoInsertTimeline.checked : true;
        const currentInsertMode = insertMode ? insertMode.value : 'caption_track';
        const styleOptions = {
            font: (subFont ? subFont.value.trim() : '') || 'Arial-BoldMT',
            size: parseInt(subSize ? subSize.value : '65') || 65,
            color: (subColor ? subColor.value : '#FFFFFF') || '#FFFFFF',
            strokeColor: (subStrokeColor ? subStrokeColor.value : '#000000') || '#000000',
            strokeWidth: parseInt(subStrokeWidth ? subStrokeWidth.value : '8') || 8,
            posY: parseInt(subPosY ? subPosY.value : '85') || 85,
            maxChars: parseInt(maxCharsPerLine ? maxCharsPerLine.value : '42') || 42
        };

        saveSettings();
        stopVoicePreview();
        setProcessingState(true, "Đang xử lý...");
        clearLog();
        ProgressTracker.reset();

        const tempFilesTracker = [];
        const uploadedFileResources = [];

        try {
            // ----------------------------------------------------
            // CHẶNG 1–3: Xuất Proxy -> Cắt đoạn 90s -> Bước 1 Quét AI
            // ----------------------------------------------------
            const proxyStartMs = Date.now();
            ProgressTracker.startStage('proxy', 'Đang chạy: Xuất Proxy & nén video bằng FFmpeg...');
            addLog("BƯỚC 1/3: Kiểm tra Sequence & chuẩn bị video chuẩn thời gian...", "step");
            const clipInfo = await callExtendScript('getSelectedClipInfo()');

            if (!clipInfo.success) {
                throw new Error(clipInfo.error || "Không thể lấy thông tin Sequence/Clip từ Premiere.");
            }

            const clips = clipInfo.clips && clipInfo.clips.length > 0
                ? clipInfo.clips
                : [{ mediaPath: clipInfo.mediaPath, inPoint: 0, outPoint: 0, duration: 0, name: clipInfo.name }];

            const totalDuration = clipInfo.totalDurationSeconds || 0;
            let firstClipStartSeconds = Number(clipInfo.firstClipStartSec !== undefined ? clipInfo.firstClipStartSec : clipInfo.firstClipStartSeconds) || 0;
            let sequenceEndSec = Number(clipInfo.sequenceEndSec) || (firstClipStartSeconds + totalDuration);
            const seqSettings = clipInfo.sequenceSettings || { width: 1920, height: 1080, fps: 29.97, timebase: 30 };

            addLog(`Sequence: "${clipInfo.sequenceName || clipInfo.name}" | firstClipStartSec: ${firstClipStartSeconds.toFixed(2)}s | sequenceDurationSec: ${formatSecondsToMMSS(totalDuration)} (${totalDuration.toFixed(2)}s)`, "info");

            // 1. Ưu tiên xuất Proxy trực tiếp toàn bộ Sequence từ 00:00:00 (ENCODE_ENTIRE / workAreaType = 0)
            let rawProxyPath = '';
            if (clipInfo.hasActiveSequence) {
                addLog("🎬 Đang xuất Proxy toàn bộ Sequence từ 00:00:00 bằng Premiere (ENCODE_ENTIRE / workAreaType = 0)...", "info");
                const directExport = await tryExportPremiereDirectProxy(tempFilesTracker);
                if (directExport.success && directExport.proxyPath) {
                    rawProxyPath = directExport.proxyPath;
                    clipInfo.renderedViaPremiereDirect = true;
                    firstClipStartSeconds = Number(directExport.firstClipStartSec) || firstClipStartSeconds;
                    if (directExport.sequenceDurationSec > 0) {
                        clipInfo.sequenceDurationSec = directExport.sequenceDurationSec;
                    }
                    if (directExport.sequenceEndSec > 0) {
                        sequenceEndSec = directExport.sequenceEndSec;
                    }
                    addLog(`✅ Premiere đã xuất toàn bộ Sequence từ 00:00:00 (workAreaType=${directExport.workAreaType}) | firstClipStartSec=${firstClipStartSeconds.toFixed(2)}s | sequenceDurationSec=${(clipInfo.sequenceDurationSec || totalDuration).toFixed(2)}s`, "success");
                } else {
                    addLog(`⚠️ Không thể xuất Proxy trực tiếp qua Premiere (${directExport.error}). Chuyển sang nén trực tiếp các clip bằng FFmpeg...`, "warning");
                }
            }

            if (!rawProxyPath) {
                rawProxyPath = await prepareMasterVideoForAI(clips, useFfmpeg, tempFilesTracker, clipInfo);
            }

            // Đối chiếu thời lượng thực Sequence Premiere vs Proxy gốc trước khi chuẩn hóa
            let rawProxyDurationSec = await getActualVideoDurationSec(rawProxyPath);
            const sequenceDurationSec = Number(clipInfo.sequenceDurationSec || clipInfo.sequenceDurationSeconds || totalDuration) || rawProxyDurationSec;
            const timelineCeilingSec = clipInfo.renderedViaPremiereDirect
                ? ((sequenceEndSec > 0) ? sequenceEndSec : sequenceDurationSec)
                : sequenceDurationSec;
            latestSequenceDurationSec = timelineCeilingSec;
            addLog(`⏱️ Đối chiếu gốc: Sequence = ${formatSecondsToMMSS(sequenceDurationSec)} (${sequenceDurationSec.toFixed(2)}s) | firstClipStartSec = ${firstClipStartSeconds.toFixed(2)}s | Proxy gốc = ${formatSecondsToMMSS(rawProxyDurationSec)} (${rawProxyDurationSec.toFixed(2)}s)`, "info");

            const hasFfmpegAvail = await checkFfmpegAvailable();
            if (timelineCeilingSec > 0 && rawProxyDurationSec > timelineCeilingSec + 1.0 && hasFfmpegAvail) {
                addLog(`✂️ Video Proxy gốc dài hơn Sequence (${rawProxyDurationSec.toFixed(2)}s > ${timelineCeilingSec.toFixed(2)}s). Đang cắt gọn đuôi Proxy về đúng ${timelineCeilingSec.toFixed(2)}s...`, "warning");
                rawProxyPath = await trimProxyVideoToDuration(rawProxyPath, timelineCeilingSec, tempFilesTracker);
                rawProxyDurationSec = await getActualVideoDurationSec(rawProxyPath);
                addLog(`✅ Đã cắt gọn đuôi Proxy: ${formatSecondsToMMSS(rawProxyDurationSec)} (${rawProxyDurationSec.toFixed(2)}s)`, "success");
            }

            // 2. Bước chuẩn hóa Proxy 1 lần duy nhất (prepareGlobalStampedProxy): CFR 5fps + đốt Đồng Hồ Toàn Cục HH:MM:SS màu vàng
            let masterVideoPath = rawProxyPath;
            if (hasFfmpegAvail) {
                const stampedResult = await prepareGlobalStampedProxy(rawProxyPath, tempFilesTracker);
                masterVideoPath = stampedResult.stampedPath;
            } else {
                addLog("❌ CẢNH BÁO: Máy không có FFmpeg nên không thể chuẩn hóa CFR 5fps & đốt Đồng Hồ Toàn Cục lên Proxy!", "error");
            }

            const proxyElapsedSec = Math.max(1, Math.round((Date.now() - proxyStartMs) / 1000));
            const proxyDurationSec = await getActualVideoDurationSec(masterVideoPath);
            ProgressTracker.completeStage('proxy', `Xuất Proxy (${proxyElapsedSec}s)`);

            const effectiveTotalDuration = (timelineCeilingSec > 0)
                ? Math.min(timelineCeilingSec, proxyDurationSec > 0 ? proxyDurationSec : timelineCeilingSec)
                : (proxyDurationSec || totalDuration);
            const effectiveTimelineInsertStartSec = clipInfo.renderedViaPremiereDirect ? 0 : firstClipStartSeconds;

            const modelCandidates = await getModelCandidates(apiKey, primaryModel);
            addLog(`🤖 Danh sách model sẵn sàng (${modelCandidates.length}): Ưu tiên "${modelCandidates[0]}", dự phòng tự động: [${modelCandidates.slice(1, 6).join(', ')}]`, "info");

            const rawSrt = await processChunks(
                masterVideoPath, effectiveTotalDuration, useFfmpeg, apiKey, systemPrompt, selectedLanguage, modelCandidates, storyContextValue, tempFilesTracker, uploadedFileResources
            );

            // ----------------------------------------------------
            // CHẶNG 4: Bước 2 Biên tập mạch truyện Creative Inventions (Khoá cứng ID, Timestamp & Visual Anchor 1-1)
            // ----------------------------------------------------
            const step1CueCount = parseSrtBlocksStrict(rawSrt).length;
            ProgressTracker.startStage('step2', `Đang chạy: Bước 2 - Biên tập mạch truyện (${step1CueCount} câu)...`);
            const step2Result = await unifyAndRefineStoryline(
                rawSrt, currentPersona, storyContextValue, 'English', apiKey, modelCandidates, timelineCeilingSec
            );
            const refinedSrtRaw = (typeof step2Result === 'string') ? step2Result : step2Result.srt;
            const rawStep2Segments = (step2Result && Array.isArray(step2Result.segments))
                ? step2Result.segments
                : parseSrtToCues(refinedSrtRaw).map((c, idx) => {
                    const startMs = Math.max(0, Math.round(c.startSec * 1000));
                    const endMs = Math.max(startMs + 500, Math.round(c.endSec * 1000));
                    return {
                        id: idx + 1,
                        startSec: startMs / 1000,
                        endSec: endMs / 1000,
                        timecode: `${msToTimeStr(startMs)} --> ${msToTimeStr(endMs)}`,
                        visualAction: c.text,
                        text: c.text,
                        viText: ''
                    };
                });

            // Bảo vệ mốc gốc (Strict Anchor Preservation): chỉ kẹp riêng câu ngoại lai vượt quá timelineCeilingSec
            const step2Segments = clampSegmentsToSequenceDuration(rawStep2Segments, timelineCeilingSec);
            const refinedSrt = buildApprovedSrtFromSegments(step2Segments);

            ProgressTracker.completeStage('step2', `Bước 2 (${step2Segments.length} câu)`);
            addLog(`✅ Hoàn tất Bước 2: Đã biên tập ${step2Segments.length} câu Tiếng Anh (khóa neo Hình-Tiếng 1-1 + bản dịch VI tham khảo, giữ nguyên mốc gốc trong ${formatSecondsToMMSS(timelineCeilingSec)}).`, "success");

            // ----------------------------------------------------
            // CHẶNG 5: Bước 3 Tạo Chapters (Mốc chương)
            // ----------------------------------------------------
            ProgressTracker.startStage('step3', 'Đang chạy: Bước 3 - Tạo Chapters (Mốc chương)...');
            addLog("📑 BƯỚC 3/3: Đang tạo danh sách Chapters (Mốc chương) từ kịch bản...", "step");
            const rawVideoChapters = await generateVideoChapters(
                refinedSrt, storyContextValue, 'English', apiKey, modelCandidates, timelineCeilingSec
            );
            const videoChapters = clampChaptersToSequenceDuration(rawVideoChapters, timelineCeilingSec);
            renderChaptersTab(videoChapters, effectiveTimelineInsertStartSec);
            ProgressTracker.completeStage('step3', videoChapters.length > 0 ? `Chapters (${videoChapters.length})` : 'Chapters (0)');
            if (videoChapters.length > 0) {
                addLog(`✅ Đã tạo ${videoChapters.length} Chapters: ${videoChapters.map(c => `${formatSecondsToMMSS(c.startSec)} ${c.title}`).join(' | ')}`, "success");
            }

            // ----------------------------------------------------
            // CHẶNG 6A: AUTOSAVE PHIÊN (LẦN 1) -> TẠM DỪNG & MỞ TAB DUYỆT KỊCH BẢN
            // ----------------------------------------------------
            const originalMediaPath = clips[0].mediaPath;
            const originalDir = path.dirname(originalMediaPath);
            const sequenceNameDisplay = clipInfo.sequenceName || path.basename(originalMediaPath, path.extname(originalMediaPath));
            const baseName = sequenceNameDisplay.replace(/[\\/:*?"<>|]/g, '_');
            const sessionKey = SessionStore.sanitizeSessionKey(sequenceNameDisplay);

            const segmentsForReview = step2Segments.map((seg, idx) => {
                const startMs = Math.max(0, Math.round((seg.startSec || 0) * 1000));
                const endMs = Math.max(startMs + 500, Math.round((seg.endSec || (seg.startSec + 2.5)) * 1000));
                return {
                    id: seg.id || (idx + 1),
                    startSec: startMs / 1000,
                    endSec: endMs / 1000,
                    timecode: seg.timecode || `${msToTimeStr(startMs)} --> ${msToTimeStr(endMs)}`,
                    visualAction: seg.visualAction || '',
                    text: seg.text,
                    viText: seg.viText || '',
                    checked: true,
                    audioHash: '',
                    cachedMp3Path: '',
                    actualStartSec: null,
                    actualEndSec: null,
                    actualDur: null
                };
            });

            // Khởi tạo & Autosave phiên làm việc ngay khi Pha 1 (Bước 1 -> Bước 2 -> Bước 3) hoàn tất
            currentSessionState = {
                sessionKey: sessionKey,
                sequenceName: sequenceNameDisplay,
                savedAt: new Date().toISOString(),
                sequenceDurationSec: sequenceDurationSec,
                timelineCeilingSec: timelineCeilingSec,
                firstClipStartSec: firstClipStartSeconds,
                renderedViaPremiereDirect: Boolean(clipInfo.renderedViaPremiereDirect),
                baseName: baseName,
                outputDir: originalDir,
                seqSettings: seqSettings,
                chapters: videoChapters,
                lastWavPath: '',
                lastSrtPath: '',
                segments: segmentsForReview
            };
            SessionStore.saveCurrentSession();
            addLog(`💾 Đã tự động lưu phiên "${sequenceNameDisplay}" (${segmentsForReview.length} câu) — Có thể khôi phục bất kỳ lúc nào qua nút "📂 Nạp phiên gần nhất".`, "info");

            ProgressTracker.pauseStage('voice', 'Chờ duyệt', '⏸️ Đang chờ bạn duyệt kịch bản...');
            setProcessingState(true, '⏸️ Đang chờ duyệt kịch bản...');
            addLog(`⏸️ Đã tạm dừng quy trình. Đang mở bảng duyệt ${segmentsForReview.length} câu kịch bản — hãy tích chọn câu cần giữ/loại bỏ trước khi tạo SRT & Voice!`, "warning");

            const reviewDecision = await openScriptReviewModal(segmentsForReview, { standalone: false });

            if (!reviewDecision || reviewDecision.action === 'cancel') {
                ProgressTracker.cancelWaiting('⏸️ Đã hủy duyệt kịch bản — Phiên đã được lưu, có thể quay lại Tab 2 duyệt tiếp bất kỳ lúc nào.');
                addLog("⏹️ Bạn đã hủy duyệt kịch bản. Chưa ghi file SRT/Voice và chưa thay đổi Timeline.", "warning");
                return;
            }

            await executePostReviewPipeline(reviewDecision, {
                ...currentSessionState,
                totalBeforeReview: segmentsForReview.length
            });
        } catch (err) {
            console.error("Workflow error:", err);
            ProgressTracker.finishAll(false, `Lỗi: ${err.message}`);
            addLog(`❌ LỖI: ${err.message}`, "error");
        } finally {
            setReviewTabBadge(currentSessionState ? 'ready' : 'hidden', currentSessionState ? '• Đã lưu' : '');
            if (btnReopenReviewModal) btnReopenReviewModal.style.display = 'none';
            if (activeReviewSession) {
                activeReviewSession.resolve = null;
                activeReviewSession.isStandalone = true;
            }

            for (const resFile of uploadedFileResources) {
                if (resFile && resFile.name) {
                    deleteGeminiFile(resFile.name, apiKey);
                }
            }

            for (const tmpPath of tempFilesTracker) {
                try {
                    if (fs.existsSync(tmpPath)) {
                        fs.unlinkSync(tmpPath);
                    }
                } catch (e) {
                    console.warn("Lỗi xoá file tạm:", tmpPath, e);
                }
            }

            setProcessingState(false);
        }
    }

    // Run on startup
    initSettings();

})();
