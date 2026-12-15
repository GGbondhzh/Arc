import { join } from "node:path";

/**
 * Arc on-disk layout. Story facts live per book under `<bookDir>/arc/`;
 * author preferences live per project under `<projectRoot>/arc-author/`
 * so the two namespaces can never share a file.
 */
export const arcPaths = {
  truth: (bookDir: string) => join(bookDir, "arc", "truth", "story_truth.json"),
  snapshot: (bookDir: string, proposalId: string) => join(bookDir, "arc", "truth", "snapshots", `${proposalId}.json`),
  proposal: (bookDir: string, proposalId: string) => join(bookDir, "arc", "proposals", `${proposalId}.json`),
  proposalsDir: (bookDir: string) => join(bookDir, "arc", "proposals"),
  chapter: (bookDir: string, chapter: number) => join(bookDir, "arc", "chapters", `${pad(chapter)}.md`),
  job: (bookDir: string, chapter: number) => join(bookDir, "arc", "jobs", `chapter-${pad(chapter)}.json`),
  trace: (bookDir: string, chapter: number) => join(bookDir, "arc", "traces", `chapter-${pad(chapter)}.json`),
  authorPreferences: (projectRoot: string) => join(projectRoot, "arc-author", "preferences.json"),
};

export function pad(chapter: number): string {
  return String(chapter).padStart(4, "0");
}
