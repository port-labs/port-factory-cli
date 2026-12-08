// Leaf module: no imports, so handlers can read this id at class-init time
// without hitting the spec.ts -> registry -> handler -> stages cycle.
export const CLAUDE_EXECUTOR = 'claude_managed_agent';
