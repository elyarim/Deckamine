import { staticClasses } from "@decky/ui";
import { addEventListener, removeEventListener, definePlugin, routerHook } from "@decky/api";
import { FaCar } from "react-icons/fa";
import { store } from "./store";
import { rpcGetSettings } from "./rpc";
import { GlobalMotionOverlay } from "./GlobalMotionOverlay";
import { SettingsPanel } from "./SettingsPanel";
import type { MotionEvent } from "./types";

// The backend may still be starting when the frontend loads, so retry briefly.
async function loadSavedSettings(isActive: () => boolean) {
  for (let attempt = 0; attempt < 5 && isActive(); attempt++) {
    try {
      const settings = await rpcGetSettings();
      if (settings && isActive()) store.setSettings(settings);
      return;
    } catch (_) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
}

export default definePlugin(() => {
  let active = true;
  loadSavedSettings(() => active);

  routerHook.addGlobalComponent("DeckamineMotionOverlay", GlobalMotionOverlay);
  const motionListener = addEventListener<[data: MotionEvent]>("deckamine_motion", (data) => {
    if (data?.active && Number.isFinite(data.x) && Number.isFinite(data.y)) {
      store.setMotionDirect(data.x, data.y);
    } else {
      store.setMotionDirect(0, 0);
    }
  });
  return {
    name: "Deckamine",
    titleView: <div className={staticClasses.Title}>Deckamine</div>,
    content: <SettingsPanel />,
    icon: <FaCar />,
    alwaysRender: true,
    onDismount() {
      active = false;
      removeEventListener("deckamine_motion", motionListener);
      routerHook.removeGlobalComponent("DeckamineMotionOverlay");
    },
  };
});
