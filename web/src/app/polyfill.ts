// Solana libraries expect Node's Buffer. Install it before anything else loads.
import { Buffer } from "buffer";
(globalThis as any).Buffer ??= Buffer;
