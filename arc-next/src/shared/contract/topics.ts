export const TOPICS = ["books", "facts", "proposals", "chapters", "preferences", "engine", "jobs", "references", "settings", "keys", "evals", "market", "works"] as const;
export type Topic = (typeof TOPICS)[number];
