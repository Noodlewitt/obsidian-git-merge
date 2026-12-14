import {
    parseConflictBlocks,
    type ConflictBlock,
} from "src/editor/conflicts/model";

export type Resolution =
    "ours" | "theirs" | "base" | "ours-theirs" | "theirs-ours";

export type Segment =
    | { type: "text"; text: string }
    | { type: "conflict"; block: ConflictBlock; raw: string };

export interface ConflictDocument {
    /** Segments of the file, always with LF line endings. */
    segments: Segment[];
    crlf: boolean;
}

export function parseDocument(content: string): ConflictDocument {
    // Git on Windows checks files out with CRLF, which the marker parser
    // does not accept. Parse with LF and restore on assembly.
    const crlf = content.includes("\r\n");
    const text = content.replace(/\r\n/g, "\n");
    const segments: Segment[] = [];
    let end = 0;
    for (const block of parseConflictBlocks(text)) {
        if (block.from > end) {
            segments.push({ type: "text", text: text.slice(end, block.from) });
        }
        segments.push({
            type: "conflict",
            block,
            raw: text.slice(block.from, block.to),
        });
        end = block.to;
    }
    if (end < text.length) {
        segments.push({ type: "text", text: text.slice(end) });
    }
    return { segments, crlf };
}

export function getResolutionText(
    block: Pick<ConflictBlock, "ours" | "theirs" | "base">,
    resolution: Resolution
): string {
    switch (resolution) {
        case "ours":
            return block.ours;
        case "theirs":
            return block.theirs;
        case "base":
            return block.base ?? "";
        case "ours-theirs":
            return block.ours + block.theirs;
        case "theirs-ours":
            return block.theirs + block.ours;
    }
}

/**
 * Builds the file content. `resolved` holds the replacement text for each
 * conflict in order. Unresolved conflicts keep their markers.
 */
export function assembleDocument(
    document: ConflictDocument,
    resolved: readonly (string | undefined)[]
): string {
    let index = 0;
    let text = "";
    for (const segment of document.segments) {
        if (segment.type === "text") {
            text += segment.text;
            continue;
        }
        let replacement = resolved[index++] ?? segment.raw;
        // A hand edited replacement must not glue itself to the next line.
        if (replacement !== "" && !replacement.endsWith("\n")) {
            replacement += "\n";
        }
        text += replacement;
    }
    return document.crlf ? text.replace(/\n/g, "\r\n") : text;
}

export function countConflicts(content: string): number {
    return parseDocument(content).segments.filter((s) => s.type === "conflict")
        .length;
}

/** Returns the text of `data`, or `undefined` if it is not UTF-8 text. */
export function decodeText(data: Uint8Array): string | undefined {
    if (data.includes(0)) return undefined;
    try {
        return new TextDecoder("utf-8", {
            fatal: true,
            ignoreBOM: true,
        }).decode(data);
    } catch {
        return undefined;
    }
}
