"use client";

import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import {
  CAMERA_FAVORITES_STORAGE_KEY,
  cameraMatchesFavorite,
  getCameraFavoriteId,
  readCameraFavoriteIds,
  toggleCameraFavorite,
  writeCameraFavoriteIds,
} from "@/lib/camera-favorites";

type CameraFavoriteLike = {
  sourceId?: string | null;
  id?: string | null;
};

const CHANGE_EVENT = "nomecontroles:favorites:cameras";
const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

export function useCameraFavorites() {
  const [favoriteIds, setFavoriteIds] = useState<string[]>([]);
  const [hasLoaded, setHasLoaded] = useState(false);

  useIsomorphicLayoutEffect(() => {
    const sync = () => {
      setFavoriteIds(readCameraFavoriteIds(window.localStorage));
      setHasLoaded(true);
    };
    sync();
    const onStorage = (event: StorageEvent) => {
      if (event.key && event.key !== CAMERA_FAVORITES_STORAGE_KEY) return;
      sync();
    };
    const onLocal = () => sync();
    window.addEventListener("storage", onStorage);
    window.addEventListener(CHANGE_EVENT, onLocal);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(CHANGE_EVENT, onLocal);
    };
  }, []);

  const toggleFavorite = useCallback((camera: CameraFavoriteLike | null | undefined) => {
    if (!getCameraFavoriteId(camera) || typeof window === "undefined") return;
    const next = toggleCameraFavorite(readCameraFavoriteIds(window.localStorage), camera);
    writeCameraFavoriteIds(next, window.localStorage);
    setFavoriteIds(next);
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }, []);

  const isFavorite = useCallback(
    (camera: CameraFavoriteLike | null | undefined) => cameraMatchesFavorite(favoriteIds, camera),
    [favoriteIds],
  );

  return { favoriteIds, hasLoaded, isFavorite, toggleFavorite, getCameraFavoriteId };
}
