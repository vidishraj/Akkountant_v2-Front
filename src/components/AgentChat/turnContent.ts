// What an assistant turn leaves in the thread, built ONE way for both a
// finished turn (done) and a broken one (error / early close).
//
// ak-ds0q review M1: on an early stream close the chat used to wipe the
// partially streamed reply and show only the error. The text (and any files)
// that already arrived are now committed as the assistant message first, and
// the error is appended after it.

/** Interleaved blocks if the turn produced a file; else the plain text; null when nothing arrived. */
export function assistantTurnContent<B extends {type: string}>(blocks: readonly B[], fullText: string): string | B[] | null {
    if (blocks.some((b) => b.type === "file_attachment")) return [...blocks];
    return fullText ? fullText : null;
}
