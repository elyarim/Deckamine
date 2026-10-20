import React, { useState, useEffect, useRef } from "react";
import { store } from "./store";
import { DotOverlay } from "./DotOverlay";

const COMPOSITION_TAG = "deckamine_motion_cues";

function getCompositionStore(element: HTMLElement | null): any {
  if (!element) return null;
  const target = element.parentElement || element;
  const fiberKey = Object.keys(target).find((k) => k.startsWith("__reactFiber"));
  if (!fiberKey) return null;
  let fiber = (target as any)[fiberKey];
  let depth = 0;
  while (fiber && depth < 250) {
    depth++;
    if (fiber.memoizedProps?.value?.CompositionStateStore) {
      return fiber.memoizedProps.value.CompositionStateStore;
    }
    fiber = fiber.return;
  }
  return null;
}

export const GlobalMotionOverlay: React.FC = () => {
  const containerRef = useRef<HTMLDivElement>(null);
  const overlayRef   = useRef<DotOverlay | null>(null);
  const [enabled, setEnabled] = useState(store.enabled);

  useEffect(() => {
    return store.subscribe(() => {
      setEnabled(store.enabled);
      if (store.enabled) overlayRef.current?.start();
      else               overlayRef.current?.stop();
    });
  }, []);

  useEffect(() => {
    if (!containerRef.current) return;
    const ov = new DotOverlay(containerRef.current);
    overlayRef.current = ov;
    if (store.enabled) ov.start();
    return () => ov.destroy();
  }, []);

  useEffect(() => {
    let compStore: any = null;
    let requested = false;
    const sync = () => {
      if (!compStore) compStore = getCompositionStore(containerRef.current);
      if (!compStore?.AddMinimumCompositionStateRequest) return;
      if (store.enabled && !requested) {
        try { compStore.AddMinimumCompositionStateRequest(1, COMPOSITION_TAG); requested = true; } catch (_) {}
      } else if (!store.enabled && requested) {
        try { compStore.RemoveMinimumCompositionStateRequest(1, COMPOSITION_TAG); requested = false; } catch (_) {}
      }
    };
    sync();
    const iv = setInterval(sync, 1500);
    return () => {
      clearInterval(iv);
      if (compStore && requested) try { compStore.RemoveMinimumCompositionStateRequest(1, COMPOSITION_TAG); } catch (_) {}
    };
  }, [enabled]);

  return (
    <div
      ref={containerRef}
      id="deckamine-global-overlay"
      style={{
        position: "fixed",
        inset: 0,
        width: "100vw",
        height: "100vh",
        pointerEvents: "none",
        zIndex: 2147483647,
        overflow: "hidden",
        background: "transparent",
        backgroundColor: "transparent",
      }}
    />
  );
};
