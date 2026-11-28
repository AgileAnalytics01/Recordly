import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	args: [] as string[][],
	sessions: new Map<string, { webcamPath: string; timeOffsetMs: number }>(),
	meta: new Map<string, { width: number; height: number; frameRate: number; duration: number }>(),
}));
vi.mock("node:child_process", () => ({
	execFile: (
		_file: string,
		args: string[],
		_options: unknown,
		callback: (error: null, stdout: string, stderr: string) => void,
	) => {
		mocks.args.push(args);
		void fs.writeFile(args[args.length - 1], "encoded").then(() => callback(null, "", ""));
	},
}));
vi.mock("../ffmpeg/binary", () => ({ getFfmpegBinaryPath: () => "ffmpeg" }));
vi.mock("../ffmpeg/metadata", () => ({
	probeNativeVideoMetadata: async (_binary: string, file: string) => ({
		hasAudio: false,
		...(mocks.meta.get(file) ?? { width: 640, height: 360, frameRate: 30, duration: 4 }),
	}),
}));
vi.mock("../project/manager", () => ({
	rememberApprovedLocalReadPath: vi.fn(),
	resolveApprovedLocalMediaPath: async (file: string) => file,
}));
vi.mock("../project/session", () => ({
	persistRecordingSessionManifest: vi.fn(),
	resolveRecordingSession: async (video: string) => mocks.sessions.get(video) ?? null,
}));

import { composeSequenceWebcam, sequenceWebcamOutputs } from "./sequenceWebcam";

let directory = "";
beforeEach(async () => {
	directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "recordly-webcam-")));
	mocks.args = [];
	mocks.sessions.clear();
	mocks.meta.clear();
});
afterEach(async () => {
	await fs.rm(directory, { recursive: true, force: true });
});

async function setupAppend() {
	const media = path.join(directory, ".recordly-media");
	await fs.mkdir(media);
	const current = path.join(media, "0b1f6c2e-3a4d-4c5e-8f90-123456789abc.mp4");
	const currentWebcam = sequenceWebcamOutputs(current)[0];
	await fs.writeFile(currentWebcam, "composed webcam");
	const added = path.join(directory, "take.mp4");
	const addedWebcam = path.join(directory, "take-webcam.mp4");
	await fs.writeFile(addedWebcam, "raw webcam");
	mocks.sessions.set(added, { webcamPath: addedWebcam, timeOffsetMs: 0 });
	const work = path.join(directory, "work");
	await fs.mkdir(work);
	return { current, currentWebcam, added, work, output: path.join(media, "next.mp4") };
}

it("copies the webcam track an earlier append already composed instead of encoding it again", async () => {
	const { current, currentWebcam, added, work, output } = await setupAppend();

	await composeSequenceWebcam(current, added, output, work, 4000, 2000, {
		sourcePath: currentWebcam,
		timeOffsetMs: 0,
		visibleRanges: [{ startMs: 0, endMs: 4000 }],
	} as never);

	const encodes = mocks.args.filter((args) => args.includes("libx264"));
	expect(encodes).toHaveLength(1);
	expect(encodes[0]).toContain(path.join(work, "webcam-1.mp4"));
	await expect(fs.readFile(path.join(work, "webcam-0.mp4"), "utf8")).resolves.toBe(
		"composed webcam",
	);
});

it("encodes the existing webcam when its timing or format differs", async () => {
	const { current, currentWebcam, added, work, output } = await setupAppend();
	mocks.meta.set(currentWebcam, { width: 640, height: 360, frameRate: 30, duration: 3 });

	await composeSequenceWebcam(current, added, output, work, 4000, 2000, {
		sourcePath: currentWebcam,
		timeOffsetMs: 0,
	} as never);

	expect(mocks.args.filter((args) => args.includes("libx264"))).toHaveLength(2);
});

it("keeps new webcam encodes header-compatible with earlier appends", async () => {
	const { current, currentWebcam, added, work, output } = await setupAppend();

	await composeSequenceWebcam(current, added, output, work, 4000, 2000, {
		sourcePath: currentWebcam,
		timeOffsetMs: 0,
	} as never);

	const encode = mocks.args.find((args) => args.includes("libx264"))!;
	expect(encode.slice(encode.indexOf("-preset"), encode.indexOf("-preset") + 6)).toEqual([
		"-preset",
		"fast",
		"-crf",
		"18",
		"-x264-params",
		expect.stringContaining("chroma-qp-offset=-2"),
	]);
});
