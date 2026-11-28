/**
 * x264 options for Videos/Record & add intermediates.
 *
 * Appends stream-copy earlier segments next to newly encoded ones, so these
 * options must keep the SPS/PPS identical to `-preset fast -crf 18` output.
 * They only drop search effort (subme, trellis, lookahead, motion search),
 * which roughly halves encode time. psy-rd turns off below subme 6 and x264
 * then stops lowering the chroma QP offset by 2, so that offset is pinned.
 */
export const SEQUENCE_X264_ARGS = [
	"-preset",
	"fast",
	"-crf",
	"18",
	"-x264-params",
	"subme=2:trellis=0:mixed-refs=0:rc-lookahead=10:me=dia:chroma-qp-offset=-2",
];
