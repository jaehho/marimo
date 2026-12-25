/* Copyright 2026 Marimo. All rights reserved. */

import { useAtomValue } from "jotai";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { islandsHydratedAtom } from "@/core/islands/state";
import { createPlugin } from "@/plugins/core/builder";
import type { IPluginProps } from "@/plugins/types";
import { ErrorBanner } from "../common/error-banner";
import { WIDGET_REGISTRY } from "./registry";
import { ModelNotFoundError } from "./runtime";
import { isWidgetModelId, type WidgetModelId } from "./types";

/**
 * The component's only data attribute; everything else arrives through
 * the model's comm messages, keyed by this id.
 */
interface Data {
  modelId: WidgetModelId;
}

/**
 * Value payload sent by the frontend on state updates.
 *
 * The initial value from the backend is empty — `model_id` is passed
 * via immutable data attributes (`args`) so it survives value overwrites.
 */
interface ModelIdRef {
  model_id?: WidgetModelId;
}

export const AnyWidgetPlugin = createPlugin<ModelIdRef>("marimo-anywidget")
  .withData(
    z.object({
      modelId: z.custom<WidgetModelId>(isWidgetModelId, {
        message: "Expected a non-empty widget model id",
      }),
    }),
  )
  .withFunctions({})
  .renderer((props) => <AnyWidgetSlot {...props} />);

/**
 * Wait for a model that already timed out, for as long as the view exists.
 */
async function waitForModel(
  modelId: WidgetModelId,
  signal: AbortSignal,
): Promise<void> {
  while (!signal.aborted) {
    try {
      await WIDGET_REGISTRY.getModel(modelId);
      return;
    } catch {
      // The registry forgot the model, on its timeout or a close message.
    }
  }
}

/**
 * React adapter for a runtime-owned view. React supplies only the render
 * target and its lifetime; the runtime owns models, generations, CSS,
 * composition, and hot reload.
 */
const AnyWidgetSlot = (props: IPluginProps<ModelIdRef, Data>) => {
  const { modelId } = props.data;
  const htmlRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<Error>();
  const canCreateView = useAtomValue(islandsHydratedAtom);

  useEffect(() => {
    if (!canCreateView) {
      return;
    }
    const el = htmlRef.current;
    if (!el) {
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    const createView = () =>
      WIDGET_REGISTRY.createView({ modelId, el, signal });
    const mount = async (): Promise<void> => {
      try {
        await createView();
      } catch (error) {
        // A missing child is the parent widget's error to handle.
        const isMissing =
          error instanceof ModelNotFoundError && error.key === modelId;
        if (!isMissing || signal.aborted) {
          throw error;
        }
        setError(error);
        await waitForModel(modelId, signal);
        await createView();
        if (!signal.aborted) {
          setError(undefined);
        }
      }
    };
    setError(undefined);
    mount().catch((error) => {
      if (!signal.aborted) {
        setError(error instanceof Error ? error : new Error(String(error)));
      }
    });
    return () => controller.abort();
  }, [canCreateView, modelId]);

  return (
    <>
      {error ? <ErrorBanner error={error} /> : null}
      <div ref={htmlRef} />
    </>
  );
};

export const visibleForTesting = {
  AnyWidgetSlot,
};
