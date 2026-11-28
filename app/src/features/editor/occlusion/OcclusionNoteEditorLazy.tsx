/** Lazy entry for the occlusion editor so it stays out of the startup bundle (SIZE-2, G7). */
import { lazy, Suspense } from "react";
import { Spinner } from "../../../design/primitives/Spinner";
import type { OcclusionNoteEditorProps } from "./OcclusionNoteEditor";

const Inner = lazy(() => import("./OcclusionNoteEditor"));

export function OcclusionNoteEditorLazy(props: OcclusionNoteEditorProps) {
  return (
    <Suspense fallback={<Spinner />}>
      <Inner {...props} />
    </Suspense>
  );
}
