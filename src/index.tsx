import { staticClasses } from "@decky/ui";
import { addEventListener, removeEventListener, definePlugin, routerHook } from "@decky/api";
import { FaCar } from "react-icons/fa";
import { store } from "./store";
import { GlobalMotionOverlay } from "./GlobalMotionOverlay";
import { SettingsPanel } from "./SettingsPanel";
import { rpcGetSettings } from "./rpc";
import type { MotionEvent } from "./types";

export default definePlugin(() => {
  routerHook.addGlobalComponent("DeckamineMotionOverlay", GlobalMotionOverlay);
  let disposed = false;
  const loadSettings = async (attempt: number) => {
    try {
      const s = await rpcGetSettings();
      if (!disposed && s) store.setSettings(s);
    } catch {
      if (!disposed && attempt < 20) setTimeout(() => loadSettings(attempt + 1), 1500);
    }
  };
  loadSettings(0);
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
      disposed = true;
      removeEventListener("deckamine_motion", motionListener);
      routerHook.removeGlobalComponent("DeckamineMotionOverlay");
    },
  };
});
