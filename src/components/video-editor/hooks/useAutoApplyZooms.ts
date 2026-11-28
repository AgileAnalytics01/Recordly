import type { Span } from "dnd-timeline";
import { useEffect, useRef } from "react";
import { DEFAULT_ZOOM_BLOCK_DURATION_MS } from "../timeline/core/constants";
import {
	buildManualRecordingZoomRegions,
	type RecordingZoomMarker,
} from "../timeline/recordingZoomMarkers";
import { buildInteractionZoomSuggestions } from "../timeline/zoomSuggestionUtils";
import type { ClipRegion, CursorTelemetryPoint, ZoomFocus, ZoomMode, ZoomRegion } from "../types";

interface Input {
	enabled: boolean;
	sourcePath: string | null;
	ready: boolean;
	isSavedProject: boolean;
	totalMs: number;
	clipRegions: ClipRegion[];
	zoomRegions: ZoomRegion[];
	cursorTelemetry: CursorTelemetryPoint[];
	cursorTelemetrySourcePath: string | null;
	recordingZoomMarkers: RecordingZoomMarker[];
	onZoomSuggested: (span: Span, focus: ZoomFocus, mode?: ZoomMode) => void;
	/** A clip just appended to the timeline (Record & add or Videos), awaiting its own zooms. */
	appendedClip?: AppendedClip | null;
}

export interface AppendedClip {
	/** Combined source the append produced; zooms wait for its cursor telemetry. */
	sourcePath: string;
	clipIds: string[];
}

/** Returns false while media or matching cursor data is still hydrating. */
export function applyAutomaticZooms(input: Input): boolean {
	if (!input.ready || !input.sourcePath || !Number.isFinite(input.totalMs) || input.totalMs <= 0)
		return false;
	if (input.isSavedProject || input.zoomRegions.length > 0) return true;
	// Imported sequences get new media paths too. Only start on an unedited take;
	// adding/trimming clips while telemetry loads must preserve the user's timeline.
	const clip = input.clipRegions[0];
	if (!clip) return false;
	if (
		input.clipRegions.length !== 1 ||
		clip.startMs !== 0 ||
		Math.abs(clip.endMs - input.totalMs) > 1 ||
		(clip.sourceStartMs ?? 0) !== 0 ||
		(clip.speed ?? 1) !== 1
	)
		return true;
	if (input.cursorTelemetrySourcePath !== input.sourcePath) return false;
	const manual = buildManualRecordingZoomRegions(
		input.recordingZoomMarkers,
		Math.round(input.totalMs),
	);
	if (manual.length > 0) {
		for (const region of manual) {
			input.onZoomSuggested({ start: region.start, end: region.end }, region.focus, "manual");
		}
		return true;
	}
	if (!input.enabled) return input.cursorTelemetry.length > 0;
	if (input.cursorTelemetry.length < 2) return false;
	const result = buildInteractionZoomSuggestions({
		cursorTelemetry: input.cursorTelemetry,
		clipRegions: input.clipRegions,
		totalMs: input.totalMs,
		defaultDurationMs: Math.min(DEFAULT_ZOOM_BLOCK_DURATION_MS, input.totalMs),
		reservedSpans: [],
	});
	for (const suggestion of result.suggestions) {
		input.onZoomSuggested({ start: suggestion.start, end: suggestion.end }, suggestion.focus);
	}
	return true;
}

/**
 * Suggests zooms from the clicks inside a newly appended clip only, keeping the
 * user's existing zooms. Returns false while media or its telemetry is loading.
 */
export function applyAppendedClipZooms(input: Input): boolean {
	const appended = input.appendedClip;
	if (!appended) return true;
	if (!input.ready || input.sourcePath !== appended.sourcePath) return false;
	if (!Number.isFinite(input.totalMs) || input.totalMs <= 0) return false;
	if (input.cursorTelemetrySourcePath !== input.sourcePath) return false;
	if (!input.enabled || input.cursorTelemetry.length < 2) return true;
	// Clips removed or undone before telemetry arrived are skipped.
	const clips = input.clipRegions.filter((region) => appended.clipIds.includes(region.id));
	const reserved = input.zoomRegions.map((region) => ({
		start: region.startMs,
		end: region.endMs,
	}));
	for (const clip of clips) {
		const result = buildInteractionZoomSuggestions({
			cursorTelemetry: input.cursorTelemetry,
			clipRegions: [clip],
			totalMs: input.totalMs,
			defaultDurationMs: Math.min(DEFAULT_ZOOM_BLOCK_DURATION_MS, clip.endMs - clip.startMs),
			reservedSpans: reserved,
		});
		for (const suggestion of result.suggestions) {
			if (suggestion.start < clip.startMs || suggestion.end > clip.endMs) continue;
			input.onZoomSuggested(
				{ start: suggestion.start, end: suggestion.end },
				suggestion.focus,
			);
			reserved.push({ start: suggestion.start, end: suggestion.end });
		}
	}
	return true;
}

export function useAutoApplyZooms(input: Input) {
	const checked = useRef(new Set<string>());
	const appendedChecked = useRef(new Set<string>());
	useEffect(() => {
		const appended = input.appendedClip;
		if (appended) {
			const key = `${appended.sourcePath}\n${appended.clipIds.join(",")}`;
			if (!appendedChecked.current.has(key) && applyAppendedClipZooms(input))
				appendedChecked.current.add(key);
		}
		if (!input.sourcePath || checked.current.has(input.sourcePath)) return;
		// Latch per source through StrictMode, undo, preference changes and autosaves.
		if (applyAutomaticZooms(input)) checked.current.add(input.sourcePath);
	}, [input]);
}
