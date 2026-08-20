// The server libs are plain JS by design (they run under node without a build
// step); the demo consumes them untyped.
declare module "*server/lib/brief.js";
declare module "*server/lib/cast.js";
declare module "*server/lib/compile.js";
declare module "*server/lib/engines.js";
declare module "*server/lib/inner.js";
declare module "*server/lib/providers.js";
declare module "*server/lib/tokens.js";
declare module "*server/lib/worlds.js";
