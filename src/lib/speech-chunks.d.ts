// Types for speech-chunks.js (plain JS so `node --test` can import it).
export declare const FIRST_CHUNK_CHARS: number;
export declare const LATER_CHUNK_CHARS: number;
export declare const DEFAULT_MAX_CHARS: number;
export declare function speakableText(text: string): string;
export declare function splitSentences(text: string): string[];
export declare function chunkReply(text: string, options?: { maxChars?: number; firstChars?: number; laterChars?: number }): string[];
