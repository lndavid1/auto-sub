/**
 * host.jsx - Adobe Premiere Pro ExtendScript Host for ActionSubGemini
 * Compatibility: Premiere Pro CC 2020 (14.0) to 2025+
 */

// Đảm bảo không lỗi nếu JSON chưa tồn tại trong môi trường ExtendScript cũ
if (typeof JSON === 'undefined') {
    JSON = {
        stringify: function(val) {
            if (val === null) return 'null';
            if (typeof val === 'number' || typeof val === 'boolean') return String(val);
            if (typeof val === 'string') {
                return '"' + val.replace(/\\/g, '\\\\')
                                .replace(/"/g, '\\"')
                                .replace(/\n/g, '\\n')
                                .replace(/\r/g, '\\r')
                                .replace(/\t/g, '\\t') + '"';
            }
            if (val instanceof Array) {
                var res = [];
                for (var i = 0; i < val.length; i++) {
                    res.push(JSON.stringify(val[i]));
                }
                return '[' + res.join(',') + ']';
            }
            if (typeof val === 'object') {
                var pairs = [];
                for (var key in val) {
                    if (val.hasOwnProperty(key)) {
                        pairs.push('"' + key + '":' + JSON.stringify(val[key]));
                    }
                }
                return '{' + pairs.join(',') + '}';
            }
            return '""';
        },
        parse: function(str) {
            return eval('(' + str + ')');
        }
    };
} else if (typeof JSON.parse !== 'function') {
    JSON.parse = function(str) {
        return eval('(' + str + ')');
    };
}

/**
 * Tìm ProjectItem đệ quy theo đường dẫn file hoặc tên (Duyệt ngược từ mới nhất về cũ nhất để tránh lấy nhầm bản cache cũ)
 */
function findItemInProject(rootItem, targetPath, targetName) {
    if (!rootItem || !rootItem.children) return null;
    for (var i = rootItem.children.numItems - 1; i >= 0; i--) {
        var child = rootItem.children[i];
        if (child) {
            var mPath = child.getMediaPath ? child.getMediaPath() : "";
            if (targetPath && mPath && mPath.toLowerCase() === targetPath.toLowerCase()) {
                return child;
            }
            if (targetName && child.name && child.name.toLowerCase() === targetName.toLowerCase()) {
                return child;
            }
            if (child.type === ProjectItemType.BIN || child.children) {
                var found = findItemInProject(child, targetPath, targetName);
                if (found) return found;
            }
        }
    }
    return null;
}

/**
 * Quy đổi đối tượng Time của Premiere sang giây chính xác từ ticks (ticks / 254016000000)
 */
function timeObjToSecondsExact(timeObj) {
    var TICKS_PER_SECOND = 254016000000;
    if (!timeObj) return null;
    try {
        if (timeObj.ticks !== undefined && timeObj.ticks !== null && String(timeObj.ticks).length > 0) {
            var tickNum = Number(timeObj.ticks);
            if (!isNaN(tickNum)) {
                return tickNum / TICKS_PER_SECOND;
            }
        }
    } catch (e) {}
    try {
        if (timeObj.seconds !== undefined && timeObj.seconds !== null) {
            var secNum = Number(timeObj.seconds);
            if (!isNaN(secNum)) {
                return secNum;
            }
        }
    } catch (e2) {}
    return null;
}

/**
 * Tính chính xác thời lượng thực (sequenceDurationSec) của Active Sequence:
 * = khoảng thời gian từ điểm bắt đầu clip đầu tiên đến điểm kết thúc clip video/audio cuối cùng (quy đổi từ ticks / 254016000000),
 * tuyệt đối không lấy khoảng trống thừa phía sau clip cuối cùng.
 */
function getSequenceRealBoundsSeconds(activeSeq) {
    var result = { minStartSec: 0, maxEndSec: 0, durationSec: 0, foundClips: false };
    if (!activeSeq) return result;

    var minStart = null;
    var maxEnd = null;

    function scanTrackCollection(tracks) {
        if (!tracks) return;
        for (var t = 0; t < tracks.numTracks; t++) {
            var tr = tracks[t];
            if (tr && tr.clips && tr.clips.numItems > 0) {
                for (var c = 0; c < tr.clips.numItems; c++) {
                    var clip = tr.clips[c];
                    if (!clip) continue;
                    var cStart = timeObjToSecondsExact(clip.start);
                    var cEnd = timeObjToSecondsExact(clip.end);
                    if (cStart !== null && cEnd !== null && cEnd > cStart) {
                        if (minStart === null || cStart < minStart) minStart = cStart;
                        if (maxEnd === null || cEnd > maxEnd) maxEnd = cEnd;
                    }
                }
            }
        }
    }

    try { scanTrackCollection(activeSeq.videoTracks); } catch (e1) {}
    try { scanTrackCollection(activeSeq.audioTracks); } catch (e2) {}

    if (minStart !== null && maxEnd !== null && maxEnd > minStart) {
        result.foundClips = true;
        result.minStartSec = Math.max(0, Math.round(minStart * 1000) / 1000);
        result.maxEndSec = Math.round(maxEnd * 1000) / 1000;
        result.durationSec = Math.round((maxEnd - minStart) * 1000) / 1000;
        return result;
    }

    // Fallback chỉ khi không đọc được clip nào từ track
    var TICKS_PER_SECOND = 254016000000;
    try {
        if (activeSeq.end !== undefined && activeSeq.end !== null) {
            var endSec = timeObjToSecondsExact(activeSeq.end);
            if (endSec === null) {
                var endTicks = Number(activeSeq.end);
                var zeroTicks = (activeSeq.zeroPoint !== undefined && activeSeq.zeroPoint !== null) ? Number(activeSeq.zeroPoint) : 0;
                if (!isNaN(endTicks) && endTicks > 0) {
                    endSec = (endTicks > 10000000) ? ((endTicks - (isNaN(zeroTicks) ? 0 : zeroTicks)) / TICKS_PER_SECOND) : endTicks;
                }
            }
            if (endSec !== null && endSec > 0) {
                result.maxEndSec = Math.round(endSec * 1000) / 1000;
                result.durationSec = result.maxEndSec;
            }
        }
    } catch (e3) {}

    return result;
}

function getSequenceRealDurationSeconds(activeSeq) {
    return getSequenceRealBoundsSeconds(activeSeq).durationSec;
}

/**
 * Lấy danh sách toàn bộ các clip được chọn hoặc toàn bộ Sequence trên Timeline
 * Đồng thời trích xuất thông số Sequence Settings (Width, Height, FPS) để tạo XML chuẩn
 */
function getSelectedClipInfo() {
    try {
        if (!app.project) {
            return JSON.stringify({
                success: false,
                error: "Chưa mở dự án Premiere Pro nào. Vui lòng mở Project."
            });
        }

        var collectedClips = [];
        var activeSeq = app.project.activeSequence;

        // Trích xuất Sequence Settings
        var seqSettingsData = {
            width: 1920,
            height: 1080,
            fps: 29.97,
            timebase: 30
        };

        if (activeSeq && activeSeq.getSettings) {
            var sSettings = activeSeq.getSettings();
            if (sSettings) {
                if (sSettings.videoFrameWidth) seqSettingsData.width = Number(sSettings.videoFrameWidth);
                if (sSettings.videoFrameHeight) seqSettingsData.height = Number(sSettings.videoFrameHeight);
                if (sSettings.videoFrameRate && sSettings.videoFrameRate.seconds) {
                    var secPerFrame = Number(sSettings.videoFrameRate.seconds);
                    if (secPerFrame > 0) {
                        seqSettingsData.fps = Math.round((1 / secPerFrame) * 100) / 100;
                        seqSettingsData.timebase = Math.round(seqSettingsData.fps);
                    }
                }
            }
        }

        // -------------------------------------------------------------
        // TRƯỜNG HỢP 1: KIỂM TRA TRÊN ACTIVE SEQUENCE (TIMELINE)
        // -------------------------------------------------------------
        if (activeSeq && activeSeq.videoTracks) {
            var selectedTimelineClips = [];
            var allTimelineClips = [];

            // Duyệt qua tất cả các video track trên Timeline
            for (var t = 0; t < activeSeq.videoTracks.numTracks; t++) {
                var track = activeSeq.videoTracks[t];
                if (track && track.clips) {
                    for (var c = 0; c < track.clips.numItems; c++) {
                        var trackClip = track.clips[c];
                        if (trackClip && trackClip.projectItem) {
                            var mPath = trackClip.projectItem.getMediaPath ? trackClip.projectItem.getMediaPath() : "";
                            if (mPath && mPath.length > 0) {
                                var fileObj = new File(mPath);
                                if (fileObj.exists) {
                                    var srcInVal = timeObjToSecondsExact(trackClip.inPoint);
                                    var srcOutVal = timeObjToSecondsExact(trackClip.outPoint);
                                    var seqStartVal = timeObjToSecondsExact(trackClip.start);
                                    var seqEndVal = timeObjToSecondsExact(trackClip.end);
                                    var srcIn = (srcInVal !== null) ? srcInVal : 0;
                                    var srcOut = (srcOutVal !== null) ? srcOutVal : 0;
                                    var seqStart = (seqStartVal !== null) ? seqStartVal : 0;
                                    var seqEnd = (seqEndVal !== null) ? seqEndVal : 0;
                                    var durSec = (seqEnd > seqStart) ? (seqEnd - seqStart) : ((srcOut > srcIn) ? (srcOut - srcIn) : 0);

                                    var clipData = {
                                        name: trackClip.name || trackClip.projectItem.name,
                                        mediaPath: mPath,
                                        seqStart: seqStart,
                                        seqEnd: seqEnd,
                                        srcIn: srcIn,
                                        srcOut: srcOut,
                                        inPoint: srcIn,
                                        outPoint: srcOut,
                                        start: seqStart,
                                        end: seqEnd,
                                        duration: durSec,
                                        trackIndex: t,
                                        nodeId: trackClip.projectItem.nodeId || ""
                                    };

                                    allTimelineClips.push(clipData);

                                    if (trackClip.isSelected && trackClip.isSelected()) {
                                        selectedTimelineClips.push(clipData);
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // Luôn lấy đầy đủ 100% toàn bộ các clip trên Active Sequence để render và tạo phụ đề trọn vẹn từ đầu đến cuối
            if (allTimelineClips.length > 0) {
                collectedClips = allTimelineClips;
            } else if (selectedTimelineClips.length > 0) {
                collectedClips = selectedTimelineClips;
            }

            if (collectedClips.length > 0) {
                // Sắp xếp các clip theo thứ tự thời gian xuất hiện trên timeline (start)
                collectedClips.sort(function(a, b) {
                    if (a.start !== b.start) {
                        return a.start - b.start;
                    }
                    return a.trackIndex - b.trackIndex;
                });

                var totalTimelineDuration = 0;
                var minStart = collectedClips[0].start;
                var maxEnd = collectedClips[0].end;

                for (var k = 0; k < collectedClips.length; k++) {
                    if (collectedClips[k].start < minStart) minStart = collectedClips[k].start;
                    if (collectedClips[k].end > maxEnd) maxEnd = collectedClips[k].end;
                    totalTimelineDuration += collectedClips[k].duration;
                }

                var spanDuration = (maxEnd > minStart) ? (maxEnd - minStart) : totalTimelineDuration;
                var seqBounds = getSequenceRealBoundsSeconds(activeSeq);
                var sequenceDurationSec = (seqBounds.foundClips && seqBounds.durationSec > 0)
                    ? seqBounds.durationSec
                    : (Math.round(spanDuration * 1000) / 1000);
                var firstClipStartSec = (seqBounds.foundClips)
                    ? seqBounds.minStartSec
                    : Math.max(0, Math.round(minStart * 1000) / 1000);

                return JSON.stringify({
                    success: true,
                    hasActiveSequence: true,
                    sourceType: "timeline_all",
                    sequenceName: activeSeq.name,
                    sequenceDurationSec: sequenceDurationSec,
                    sequenceDurationSeconds: sequenceDurationSec,
                    sequenceEndSec: seqBounds.maxEndSec,
                    totalClips: collectedClips.length,
                    totalDurationSeconds: sequenceDurationSec,
                    firstClipStartSec: firstClipStartSec,
                    firstClipStartSeconds: firstClipStartSec,
                    clips: collectedClips,
                    mediaPath: collectedClips[0].mediaPath,
                    name: (collectedClips.length === 1) ? collectedClips[0].name : (activeSeq.name + " (" + collectedClips.length + " clips)"),
                    sequenceSettings: seqSettingsData
                });
            }
        }

        // -------------------------------------------------------------
        // TRƯỜNG HỢP 2: KIỂM TRA TRONG PROJECT PANEL
        // -------------------------------------------------------------
        var projectPanelClips = [];
        if (app.getProjectViewIDs && app.getProjectItemsFromViewID) {
            var viewIDs = app.getProjectViewIDs();
            if (viewIDs && viewIDs.length > 0) {
                for (var v = 0; v < viewIDs.length; v++) {
                    var items = app.getProjectItemsFromViewID(viewIDs[v]);
                    if (items && items.length > 0) {
                        for (var i = 0; i < items.length; i++) {
                            var item = items[i];
                            if (item) {
                                var pPath = item.getMediaPath ? item.getMediaPath() : "";
                                if (pPath && pPath.length > 0) {
                                    var fObj = new File(pPath);
                                    if (fObj.exists) {
                                        projectPanelClips.push({
                                            name: item.name || fObj.name,
                                            mediaPath: pPath,
                                            seqStart: 0,
                                            seqEnd: 0,
                                            srcIn: 0,
                                            srcOut: 0,
                                            inPoint: 0,
                                            outPoint: 0,
                                            start: 0,
                                            end: 0,
                                            duration: 0,
                                            sizeBytes: fObj.length
                                        });
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        if (projectPanelClips.length > 0) {
            return JSON.stringify({
                success: true,
                sourceType: "project_panel",
                sequenceName: "",
                sequenceDurationSec: 0,
                sequenceDurationSeconds: 0,
                sequenceEndSec: 0,
                totalClips: projectPanelClips.length,
                totalDurationSeconds: 0,
                firstClipStartSec: 0,
                firstClipStartSeconds: 0,
                clips: projectPanelClips,
                mediaPath: projectPanelClips[0].mediaPath,
                name: projectPanelClips[0].name,
                sequenceSettings: seqSettingsData
            });
        }

        return JSON.stringify({
            success: false,
            error: "Không tìm thấy clip nào đang được chọn hoặc Sequence rỗng. Vui lòng mở Sequence hoặc chọn clip trong Project Panel."
        });

    } catch (e) {
        return JSON.stringify({
            success: false,
            error: "Lỗi ExtendScript getSelectedClipInfo: " + e.toString() + " (Line: " + e.line + ")"
        });
    }
}

/**
 * Xuất Proxy trực tiếp toàn bộ Active Sequence từ 00:00:00 bằng Premiere Pro (exportAsMediaDirect).
 * BẮT BUỘC dùng chế độ ENCODE_ENTIRE (workAreaType = 0), KHÔNG xuất theo Work Area hay In/Out.
 * Trả về chính xác firstClipStartSec và sequenceDurationSec để đối chiếu 1:1 với Timeline.
 */
function exportSequenceProxyDirect(outputPath, presetPath) {
    try {
        if (!app.project || !app.project.activeSequence) {
            return JSON.stringify({
                success: false,
                error: "Không tìm thấy Active Sequence trong Premiere Pro."
            });
        }

        var activeSeq = app.project.activeSequence;
        if (!activeSeq.exportAsMediaDirect) {
            return JSON.stringify({
                success: false,
                error: "Phiên bản Premiere Pro hiện tại không hỗ trợ exportAsMediaDirect."
            });
        }

        var presetFile = new File(presetPath);
        if (!presetFile.exists) {
            return JSON.stringify({
                success: false,
                error: "Không tìm thấy file Preset EPR: " + presetPath
            });
        }

        var seqBounds = getSequenceRealBoundsSeconds(activeSeq);
        var firstClipStartSec = seqBounds.foundClips ? seqBounds.minStartSec : 0;
        var sequenceEndSec = (seqBounds.maxEndSec > 0) ? seqBounds.maxEndSec : seqBounds.durationSec;
        var sequenceDurationSec = (seqBounds.foundClips && seqBounds.durationSec > 0)
            ? seqBounds.durationSec
            : sequenceEndSec;

        // BẮT BUỘC xuất toàn bộ Sequence từ 00:00:00 (app.encoder.ENCODE_ENTIRE / workAreaType = 0)
        // TUYỆT ĐỐI KHÔNG xuất theo In/Out (1) hay Work Area (2)
        var workAreaType = 0;
        if (app.encoder && typeof app.encoder.ENCODE_ENTIRE !== 'undefined') {
            workAreaType = app.encoder.ENCODE_ENTIRE;
        }
        if (workAreaType !== 0) {
            workAreaType = 0;
        }

        var exportResult = activeSeq.exportAsMediaDirect(outputPath, presetPath, workAreaType);

        var outFile = new File(outputPath);
        var resolvedOutputPath = outputPath;
        if (!outFile.exists || outFile.length < 1024) {
            var altFile = new File(outputPath + ".mp4");
            if (altFile.exists && altFile.length >= 1024) {
                outFile = altFile;
                resolvedOutputPath = altFile.fsName;
            }
        }

        if (!outFile.exists || outFile.length < 1024) {
            return JSON.stringify({
                success: false,
                error: "Premiere exportAsMediaDirect không tạo ra file Proxy hợp lệ (" + String(exportResult) + ").",
                firstClipStartSec: firstClipStartSec,
                sequenceDurationSec: sequenceDurationSec,
                sequenceEndSec: sequenceEndSec
            });
        }

        return JSON.stringify({
            success: true,
            outputPath: resolvedOutputPath,
            workAreaType: workAreaType,
            firstClipStartSec: firstClipStartSec,
            firstClipStartSeconds: firstClipStartSec,
            sequenceDurationSec: sequenceDurationSec,
            sequenceEndSec: sequenceEndSec,
            renderedViaPremiereDirect: true,
            exportResult: String(exportResult)
        });
    } catch (e) {
        return JSON.stringify({
            success: false,
            error: "Lỗi ExtendScript exportSequenceProxyDirect: " + e.toString() + " (Line: " + e.line + ")"
        });
    }
}

/**
 * Import phụ đề và tự động chèn vào Active Sequence Timeline
 * @param {string} srtPath Đường dẫn tuyệt đối file .srt
 * @param {string} xmlPath Đường dẫn tuyệt đối file .xml (chế độ graphic track)
 * @param {string} mode 'caption_track' hoặc 'xml_graphic_track'
 * @param {string} styleJsonStr Chuỗi JSON tuỳ chọn kiểu chữ
 */
function importAndInsertToTimeline(srtPath, xmlPath, mode, styleJsonStr, runTimestamp, firstClipStartSeconds) {
    try {
        if (!app.project) {
            return JSON.stringify({
                success: false,
                error: "Chưa mở dự án Premiere Pro."
            });
        }

        var activeSeq = app.project.activeSequence;
        var targetBin = app.project.rootItem;
        var expectedGraphicSeqName = runTimestamp ? ("ActionSub_Graphic_Track_" + runTimestamp) : "ActionSub_Graphic_Track";
        var timelineStartOffset = Math.max(0, Number(firstClipStartSeconds) || 0);

        // -------------------------------------------------------------
        // CHẾ ĐỘ 1: CHÈN CAPTION TRACK (CHUẨN PREMIERE PRO CAPTION TRACK)
        // -------------------------------------------------------------
        if (mode === 'caption_track' || !xmlPath || xmlPath.length === 0) {
            var srtFile = new File(srtPath);
            if (!srtFile.exists) {
                return JSON.stringify({ success: false, error: "File SRT không tồn tại: " + srtPath });
            }

            // 1. Import file SRT mới (có gắn timestamp chống cache) vào Project
            var importSuccess = app.project.importFiles([srtPath], true, targetBin, false);
            var srtItem = findItemInProject(app.project.rootItem, srtPath, srtFile.name);

            // 2. Tự động đẩy lên Timeline tại đúng vị trí firstClipStartSeconds nếu có Active Sequence
            var timelineInserted = false;
            if (activeSeq && srtItem) {
                // Premiere Pro CC 2021+ (15.0+) hỗ trợ hàm tạo caption track trực tiếp
                if (activeSeq.createCaptionTrack) {
                    try {
                        var trackCreated = activeSeq.createCaptionTrack(srtItem, timelineStartOffset);
                        if (trackCreated) {
                            timelineInserted = true;
                        }
                    } catch (trackErr) {
                        // ignore
                    }
                }
            }

            if (timelineInserted) {
                return JSON.stringify({
                    success: true,
                    mode: 'caption_track',
                    message: "Đã tạo Caption Track mới (" + srtFile.name + ") và đặt phụ đề Bước 2 tại " + timelineStartOffset.toFixed(2) + "s của Sequence!",
                    inserted: true
                });
            } else {
                return JSON.stringify({
                    success: true,
                    mode: 'caption_track',
                    message: "Đã import file SRT mới (" + srtFile.name + ") vào Project. (Bạn có thể kéo file vào Timeline để tạo phụ đề).",
                    inserted: false
                });
            }
        }

        // -------------------------------------------------------------
        // CHẾ ĐỘ 2: CHÈN GRAPHIC TEXT TRACK (FULL FONT/SIZE/STROKE QUA FCP XML)
        // -------------------------------------------------------------
        if (mode === 'xml_graphic_track') {
            var xmlFile = new File(xmlPath);
            if (!xmlFile.exists) {
                // Fallback về SRT thông thường
                return importAndInsertToTimeline(srtPath, "", "caption_track", styleJsonStr, runTimestamp, timelineStartOffset);
            }

            // 1. Import file XML mới (có gắn timestamp) vào Project
            var importXmlSuccess = app.project.importFiles([xmlPath], true, targetBin, false);
            if (!importXmlSuccess) {
                return importAndInsertToTimeline(srtPath, "", "caption_track", styleJsonStr, runTimestamp, timelineStartOffset);
            }

            // 2. Tìm đúng Sequence phụ đề mới nhất được tạo từ XML theo runTimestamp (duyệt ngược từ cuối về đầu)
            var subSequenceItem = null;
            var subSequenceObj = null;

            if (app.project.sequences && app.project.sequences.numSequences > 0) {
                for (var s = app.project.sequences.numSequences - 1; s >= 0; s--) {
                    var seq = app.project.sequences[s];
                    if (seq && seq.name === expectedGraphicSeqName) {
                        subSequenceObj = seq;
                        if (seq.projectItem) {
                            subSequenceItem = seq.projectItem;
                        }
                        break;
                    }
                }
                // Fallback nếu Premiere đổi tên nhẹ: lấy sequence mới nhất có chứa expectedGraphicSeqName
                if (!subSequenceItem) {
                    for (var s2 = app.project.sequences.numSequences - 1; s2 >= 0; s2--) {
                        var seq2 = app.project.sequences[s2];
                        if (seq2 && seq2.name.indexOf(expectedGraphicSeqName) !== -1) {
                            subSequenceObj = seq2;
                            if (seq2.projectItem) {
                                subSequenceItem = seq2.projectItem;
                            }
                            break;
                        }
                    }
                }
            }

            if (!subSequenceItem) {
                subSequenceItem = findItemInProject(app.project.rootItem, "", expectedGraphicSeqName);
            }

            // 3. Đẩy Sequence phụ đề lên Track Video trên cùng của Active Sequence đúng tại vị trí timelineStartOffset
            var insertedToTimeline = false;
            if (activeSeq && subSequenceItem && activeSeq.videoTracks) {
                var numVideoTracks = activeSeq.videoTracks.numTracks;
                var targetVideoTrack = activeSeq.videoTracks[numVideoTracks - 1]; // Track trên cùng

                if (targetVideoTrack && targetVideoTrack.overwriteClip) {
                    try {
                        var insertTime = new Time();
                        insertTime.seconds = timelineStartOffset;
                        targetVideoTrack.overwriteClip(subSequenceItem, insertTime);
                        insertedToTimeline = true;
                    } catch (insertErr) {
                        // ignore
                    }
                }
            }

            // Đồng thời import kèm file SRT mới để người dùng có cả bản phụ đề gốc
            if (srtPath && new File(srtPath).exists) {
                app.project.importFiles([srtPath], true, targetBin, false);
            }

            if (insertedToTimeline) {
                return JSON.stringify({
                    success: true,
                    mode: 'xml_graphic_track',
                    message: "Đã tự động chèn Graphic Text Track mới (" + expectedGraphicSeqName + ") lên Timeline tại " + timelineStartOffset.toFixed(2) + "s!",
                    inserted: true
                });
            } else {
                return JSON.stringify({
                    success: true,
                    mode: 'xml_graphic_track',
                    message: "Đã tạo Sequence Phụ đề đồ họa mới (" + expectedGraphicSeqName + ") trong Project. Bạn có thể kéo thả vào Timeline!",
                    inserted: false
                });
            }
        }

        return JSON.stringify({
            success: true,
            message: "Đã xử lý xong phụ đề."
        });

    } catch (e) {
        return JSON.stringify({
            success: false,
            error: "Lỗi ExtendScript importAndInsertToTimeline: " + e.toString() + " (Line: " + e.line + ")"
        });
    }
}

/**
 * Tìm hoặc tạo Bin gọn gàng trong Project Panel
 */
function findOrCreateBin(rootItem, binName) {
    if (!rootItem) return null;
    try {
        if (rootItem.children) {
            for (var i = 0; i < rootItem.children.numItems; i++) {
                var child = rootItem.children[i];
                if (child && child.type === ProjectItemType.BIN && child.name === binName) {
                    return child;
                }
            }
        }
        if (rootItem.createBin) {
            var newBin = rootItem.createBin(binName);
            if (newBin) return newBin;
        }
    } catch (e) {}
    return rootItem;
}

/**
 * Chèn Chapter Markers vào Active Sequence khớp 100% với startOffsetSec
 * @param {string} chaptersJsonStr Chuỗi JSON mảng [{ startSec, title }]
 * @param {number} startOffsetSec Vị trí bắt đầu trên Timeline (giây)
 */
function insertChapterMarkersToTimeline(chaptersJsonStr, startOffsetSec) {
    try {
        if (!app.project || !app.project.activeSequence) {
            return JSON.stringify({
                success: false,
                error: "Không có Active Sequence để chèn Chapter Markers."
            });
        }

        var activeSeq = app.project.activeSequence;
        if (!activeSeq.markers) {
            return JSON.stringify({
                success: false,
                error: "Active Sequence không hỗ trợ markers."
            });
        }

        var chapters = JSON.parse(chaptersJsonStr);
        if (!chapters || !(chapters instanceof Array) || chapters.length === 0) {
            return JSON.stringify({
                success: true,
                insertedCount: 0,
                message: "Không có Chapter nào cần chèn."
            });
        }

        var baseOffset = Math.max(0, Number(startOffsetSec) || 0);
        var insertedCount = 0;

        for (var i = 0; i < chapters.length; i++) {
            var ch = chapters[i];
            if (!ch || !ch.title) continue;
            var markerSec = baseOffset + Math.max(0, Number(ch.startSec) || 0);
            try {
                var marker = activeSeq.markers.createMarker(markerSec);
                if (marker) {
                    marker.name = String(ch.title);
                    marker.comments = "ActionSub Chapter";
                    if (marker.setTypeAsChapter) {
                        marker.setTypeAsChapter();
                    }
                    insertedCount++;
                }
            } catch (mErr) {}
        }

        return JSON.stringify({
            success: true,
            insertedCount: insertedCount,
            message: "Đã chèn " + insertedCount + " Chapter Markers vào Sequence tại offset " + baseOffset.toFixed(2) + "s!"
        });
    } catch (e) {
        return JSON.stringify({
            success: false,
            error: "Lỗi ExtendScript insertChapterMarkersToTimeline: " + e.toString() + " (Line: " + e.line + ")"
        });
    }
}

/**
 * Import file Voiceover WAV và tự động chèn lên Track Audio trống (từ Track A2 trở đi, tuyệt đối không ghi đè A1)
 * @param {string} wavPath Đường dẫn tuyệt đối file _voiceover_*.wav
 * @param {number} startOffsetSec Vị trí bắt đầu trên Timeline (giây), khớp 100% với SRT và Chapter Markers
 */
function insertVoiceoverToTimeline(wavPath, startOffsetSec) {
    try {
        if (!app.project) {
            return JSON.stringify({
                success: false,
                error: "Chưa mở dự án Premiere Pro."
            });
        }

        var activeSeq = app.project.activeSequence;
        if (!activeSeq) {
            return JSON.stringify({
                success: false,
                error: "Không tìm thấy Active Sequence để chèn Voiceover."
            });
        }

        var wavFile = new File(wavPath);
        if (!wavFile.exists) {
            return JSON.stringify({
                success: false,
                error: "File Voiceover WAV không tồn tại: " + wavPath
            });
        }

        // 1. Import file WAV vào bin gọn gàng "ActionSub_Voiceover"
        var targetBin = findOrCreateBin(app.project.rootItem, "ActionSub_Voiceover");
        var imported = app.project.importFiles([wavPath], true, targetBin, false);
        var wavItem = findItemInProject(targetBin, wavPath, wavFile.name);
        if (!wavItem) {
            wavItem = findItemInProject(app.project.rootItem, wavPath, wavFile.name);
        }

        if (!wavItem) {
            return JSON.stringify({
                success: false,
                error: "Đã gọi import nhưng không tìm thấy file Voiceover trong Project Panel (" + wavFile.name + ")."
            });
        }

        // 2. Tìm Track Audio trống bắt đầu từ audioTracks[1] (Track A2) trở đi để tuyệt đối không ghi đè Track A1
        var audioTracks = activeSeq.audioTracks;
        if (!audioTracks || audioTracks.numTracks === 0) {
            return JSON.stringify({
                success: true,
                inserted: false,
                trackName: "",
                message: "Đã import Voiceover vào bin ActionSub_Voiceover nhưng Sequence không có Audio Track."
            });
        }

        var chosenTrack = null;
        var chosenTrackIndex = -1;

        for (var t = 1; t < audioTracks.numTracks; t++) {
            var track = audioTracks[t];
            if (track && (!track.clips || track.clips.numItems === 0)) {
                chosenTrack = track;
                chosenTrackIndex = t;
                break;
            }
        }

        // Nếu tất cả các track từ A2 trở đi đều đang có clip, đặt vào track audio cuối cùng (vẫn bảo vệ A1)
        if (!chosenTrack) {
            if (audioTracks.numTracks > 1) {
                chosenTrackIndex = audioTracks.numTracks - 1;
                chosenTrack = audioTracks[chosenTrackIndex];
            } else {
                // Trường hợp hy hữu Sequence chỉ có duy nhất 1 audio track (A1)
                chosenTrackIndex = 0;
                chosenTrack = audioTracks[0];
            }
        }

        var trackLabel = "A" + (chosenTrackIndex + 1);
        var timelineOffset = Math.max(0, Number(startOffsetSec) || 0);
        var inserted = false;

        if (chosenTrack) {
            var insertTime = new Time();
            insertTime.seconds = timelineOffset;
            try {
                if (chosenTrack.overwriteClip) {
                    chosenTrack.overwriteClip(wavItem, insertTime);
                    inserted = true;
                }
            } catch (e1) {
                try {
                    if (chosenTrack.overwriteClip) {
                        chosenTrack.overwriteClip(wavItem, timelineOffset);
                        inserted = true;
                    }
                } catch (e2) {
                    try {
                        if (chosenTrack.insertClip) {
                            chosenTrack.insertClip(wavItem, timelineOffset);
                            inserted = true;
                        }
                    } catch (e3) {}
                }
            }
        }

        if (inserted) {
            return JSON.stringify({
                success: true,
                inserted: true,
                trackIndex: chosenTrackIndex,
                trackName: trackLabel,
                message: "Đã tự động chèn Voiceover (" + wavFile.name + ") lên Track " + trackLabel + " tại " + timelineOffset.toFixed(2) + "s (bảo toàn âm thanh gốc A1)!"
            });
        }

        return JSON.stringify({
            success: true,
            inserted: false,
            trackIndex: chosenTrackIndex,
            trackName: trackLabel,
            message: "Đã import Voiceover (" + wavFile.name + ") vào bin ActionSub_Voiceover (hãy kéo thả vào Track " + trackLabel + " tại " + timelineOffset.toFixed(2) + "s)."
        });
    } catch (e) {
        return JSON.stringify({
            success: false,
            error: "Lỗi ExtendScript insertVoiceoverToTimeline: " + e.toString() + " (Line: " + e.line + ")"
        });
    }
}

/**
 * Tự động chấm Keyframe hạ âm lượng (Auto-Ducking) trên Track A1 (hoặc targetTrackIndex) tại các vùng có Voiceover.
 * @param {string} payloadJsonStr JSON: { ranges: [{ start, end }], duckDb: -14, fadeSec: 0.30, targetTrackIndex: 0, isReapply: false }
 */
function applyAutoDuckingToTrackA1(payloadJsonStr) {
    try {
        if (!app.project || !app.project.activeSequence) {
            return JSON.stringify({
                success: false,
                error: "Không có Active Sequence để áp dụng Auto-Ducking."
            });
        }

        var activeSeq = app.project.activeSequence;
        var payload = JSON.parse(payloadJsonStr);
        var ranges = (payload && payload.ranges && payload.ranges instanceof Array) ? payload.ranges : [];
        var duckDb = (payload && payload.duckDb !== undefined) ? Number(payload.duckDb) : -14;
        var fadeSec = (payload && payload.fadeSec !== undefined) ? Math.max(0.02, Number(payload.fadeSec)) : 0.30;
        var targetTrackIndex = (payload && payload.targetTrackIndex !== undefined) ? Number(payload.targetTrackIndex) : 0;
        var isReapply = Boolean(payload && payload.isReapply);

        if (isNaN(duckDb)) duckDb = -14;
        if (duckDb > 0) duckDb = -Math.abs(duckDb);

        if (ranges.length === 0) {
            return JSON.stringify({
                success: true,
                duckedClipsCount: 0,
                totalKeyframesAdded: 0,
                mergedRegionsCount: 0,
                message: "Không có vùng Voiceover nào để áp dụng Auto-Ducking."
            });
        }

        var audioTracks = activeSeq.audioTracks;
        if (!audioTracks || audioTracks.numTracks <= targetTrackIndex) {
            return JSON.stringify({
                success: false,
                error: "Không tìm thấy Track A" + (targetTrackIndex + 1) + " trên Active Sequence."
            });
        }

        var targetTrack = audioTracks[targetTrackIndex];
        if (!targetTrack || !targetTrack.clips || targetTrack.clips.numItems === 0) {
            return JSON.stringify({
                success: true,
                duckedClipsCount: 0,
                totalKeyframesAdded: 0,
                mergedRegionsCount: ranges.length,
                message: "Track A" + (targetTrackIndex + 1) + " không có clip âm thanh nền nào để hạ âm lượng."
            });
        }

        var DEFAULT_ZERO_DB_LINEAR = 0.17782794; // 0 dB chuẩn nội bộ ADBE Volume Level của Premiere Pro
        var duckRatio = Math.pow(10, duckDb / 20);
        var duckedClipsCount = 0;
        var totalKeyframesAdded = 0;

        function readLevelAtClipTime(prop, clipSec) {
            try {
                var tObj = new Time();
                tObj.seconds = clipSec;
                var v1 = Number(prop.getValueAtTime(tObj));
                if (!isNaN(v1) && v1 > 0) return v1;
            } catch (e1) {}
            try {
                var v2 = Number(prop.getValueAtTime(clipSec));
                if (!isNaN(v2) && v2 > 0) return v2;
            } catch (e2) {}
            try {
                var v3 = Number(prop.getValue());
                if (!isNaN(v3) && v3 > 0) return v3;
            } catch (e3) {}
            return DEFAULT_ZERO_DB_LINEAR;
        }

        function setKeyPoint(prop, clipSec, val) {
            var safeVal = Math.max(0.0001, Math.min(1.0, Number(val)));
            try {
                prop.addKey(clipSec);
                prop.setValueAtKey(clipSec, safeVal, true);
                return true;
            } catch (eNum) {
                try {
                    var tObj = new Time();
                    tObj.seconds = clipSec;
                    prop.addKey(tObj);
                    prop.setValueAtKey(tObj, safeVal, true);
                    return true;
                } catch (eObj) {
                    return false;
                }
            }
        }

        function findVolumeLevelProperty(clip) {
            if (!clip || !clip.components) return null;
            for (var c = 0; c < clip.components.numItems; c++) {
                var comp = clip.components[c];
                if (!comp) continue;
                if (comp.matchName === "ADBE Volume" || comp.displayName === "Volume") {
                    if (comp.properties && comp.properties.numItems > 0) {
                        for (var p = 0; p < comp.properties.numItems; p++) {
                            var prop = comp.properties[p];
                            if (prop && (prop.matchName === "ADBE Volume Level" || prop.displayName === "Level")) {
                                return prop;
                            }
                        }
                        if (comp.properties.numItems > 1) {
                            return comp.properties[1];
                        }
                        return comp.properties[0];
                    }
                }
            }
            return null;
        }

        for (var i = 0; i < targetTrack.clips.numItems; i++) {
            var clip = targetTrack.clips[i];
            if (!clip) continue;

            var clipStart = timeObjToSecondsExact(clip.start);
            var clipEnd = timeObjToSecondsExact(clip.end);
            var clipIn = timeObjToSecondsExact(clip.inPoint);
            if (clipStart === null || clipEnd === null || clipEnd <= clipStart) continue;
            if (clipIn === null || isNaN(clipIn)) clipIn = 0;

            var levelProp = findVolumeLevelProperty(clip);
            if (!levelProp) continue;

            // Tìm tất cả các vùng ducking có giao với khoảng [clipStart, clipEnd] (kể cả phần fade)
            var overlappingRanges = [];
            for (var r = 0; r < ranges.length; r++) {
                var rg = ranges[r];
                if (!rg) continue;
                var rStart = Number(rg.start);
                var rEnd = Number(rg.end);
                if (isNaN(rStart) || isNaN(rEnd) || rEnd <= rStart) continue;
                if ((rEnd + fadeSec) >= clipStart && (rStart - fadeSec) <= clipEnd) {
                    overlappingRanges.push({ start: rStart, end: rEnd });
                }
            }

            if (overlappingRanges.length === 0) continue;

            var toClipTime = function(seqSec) {
                return (seqSec - clipStart) + clipIn;
            };

            var clipKeysAdded = 0;
            var wasTimeVarying = false;
            try { wasTimeVarying = Boolean(levelProp.isTimeVarying()); } catch (eTV) {}

            // Nếu clip chưa bật TimeVarying, đọc 1 lần baseVal gốc rồi bật setTimeVarying(true)
            var staticBaseVal = DEFAULT_ZERO_DB_LINEAR;
            if (!wasTimeVarying) {
                try {
                    var rawStatic = Number(levelProp.getValue());
                    if (!isNaN(rawStatic) && rawStatic > 0) staticBaseVal = rawStatic;
                } catch (eSV) {}
                try {
                    levelProp.setTimeVarying(true);
                } catch (eSetTV) {}
            }

            for (var k = 0; k < overlappingRanges.length; k++) {
                var reg = overlappingRanges[k];
                var rStart = reg.start;
                var rEnd = reg.end;

                var t1 = rStart - fadeSec;
                var t2 = rStart;
                var t3 = rEnd;
                var t4 = rEnd + fadeSec;

                var baseVal = staticBaseVal;
                if (wasTimeVarying) {
                    // Ưu tiên đọc mức nền gốc tại t1 (hoặc t4 nếu clip bắt đầu giữa vùng voice) để không bị hạ kép khi áp dụng lại
                    var probeSeqSec;
                    if (t1 >= clipStart && t1 <= clipEnd) {
                        probeSeqSec = t1;
                    } else if (t4 >= clipStart && t4 <= clipEnd) {
                        probeSeqSec = t4;
                    } else {
                        probeSeqSec = Math.max(clipStart, Math.min(clipEnd, t1));
                    }
                    baseVal = readLevelAtClipTime(levelProp, toClipTime(probeSeqSec));
                }

                // Khi áp dụng lại mức dB mới, xóa keyframe cũ trong phạm vi vùng [t1, t4] trước khi ghi keyframe mới
                if (isReapply && wasTimeVarying && levelProp.removeKeyRange) {
                    try {
                        var remFrom = toClipTime(Math.max(clipStart, t1 - 0.02));
                        var remTo = toClipTime(Math.min(clipEnd, t4 + 0.02));
                        if (remTo > remFrom) {
                            levelProp.removeKeyRange(remFrom, remTo);
                        }
                    } catch (eRem) {}
                }

                var duckVal = Math.max(0.0001, baseVal * duckRatio);

                // 1. Mốc bắt đầu hạ (t1)
                if (t1 >= clipStart && t1 <= clipEnd) {
                    if (setKeyPoint(levelProp, toClipTime(t1), baseVal)) clipKeysAdded++;
                }

                // 2. Mốc đạt độ nhỏ nhất (t2) hoặc clip bắt đầu ngay giữa lúc đang có voice
                if (t2 >= clipStart && t2 <= clipEnd) {
                    if (setKeyPoint(levelProp, toClipTime(t2), duckVal)) clipKeysAdded++;
                } else if (rStart < clipStart && rEnd > clipStart) {
                    var startEdge = Math.min(clipEnd, clipStart + 0.01);
                    if (setKeyPoint(levelProp, toClipTime(startEdge), duckVal)) clipKeysAdded++;
                }

                // 3. Mốc kết thúc giữ nhỏ (t3) hoặc clip kết thúc giữa lúc đang có voice
                if (t3 >= clipStart && t3 <= clipEnd) {
                    if (setKeyPoint(levelProp, toClipTime(t3), duckVal)) clipKeysAdded++;
                } else if (rStart < clipEnd && rEnd > clipEnd) {
                    var endEdge = Math.max(clipStart, clipEnd - 0.01);
                    if (setKeyPoint(levelProp, toClipTime(endEdge), duckVal)) clipKeysAdded++;
                }

                // 4. Mốc trả lại âm lượng cũ (t4)
                if (t4 >= clipStart && t4 <= clipEnd) {
                    if (setKeyPoint(levelProp, toClipTime(t4), baseVal)) clipKeysAdded++;
                }
            }

            if (clipKeysAdded > 0) {
                duckedClipsCount++;
                totalKeyframesAdded += clipKeysAdded;
            }
        }

        return JSON.stringify({
            success: true,
            duckedClipsCount: duckedClipsCount,
            totalKeyframesAdded: totalKeyframesAdded,
            mergedRegionsCount: ranges.length,
            duckDb: duckDb,
            fadeSec: fadeSec,
            message: "Đã áp dụng Auto-Ducking (" + duckDb + " dB, fade " + fadeSec.toFixed(2) + "s) lên " + duckedClipsCount + " clip Track A" + (targetTrackIndex + 1) + " (" + ranges.length + " vùng gộp, " + totalKeyframesAdded + " keyframes)."
        });
    } catch (e) {
        return JSON.stringify({
            success: false,
            error: "Lỗi ExtendScript applyAutoDuckingToTrackA1: " + e.toString() + " (Line: " + e.line + ")"
        });
    }
}
