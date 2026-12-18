import { referenceOut } from "../queries.ts";
import type { Handlers, Services } from "./types.ts";

export const referencesHandlers = ({ store, reads }: Services): Handlers<"references"> => ({
  "references.list": (i) => reads.references(i.bookId).map(referenceOut),
  "references.get": (i) => { const r = reads.reference(i.id); return { ...referenceOut(r), text: r.text }; },
  "references.save": (i) => store.saveReference(i),
  "references.remove": (i) => { store.removeReference(i.id); return { removed: true }; },
});
