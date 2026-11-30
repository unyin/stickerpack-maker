import { useEffect, useRef, type RefObject } from "react";

/**
 * A ref that says whether the component is still mounted: true while it is,
 * false from the moment it unmounts. A promise (a save, a clipboard write, a
 * core call) can answer after the node it names is gone, and React silently
 * drops a state write on an unmounted component; reading this ref first says
 * so on purpose, and keeps the dead answer out of the tree that replaced it.
 *
 * The effect sets it true on mount rather than relying on the initial value,
 * so a remount under React's double invoke reads true again.
 */
export function useMounted(): RefObject<boolean> {
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  return live;
}
