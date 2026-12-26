"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CAMERA_FAVORITES_STORAGE_KEY,
  getCameraFavoriteId,
  isCameraFavorite,
  readCameraFavoriteIds,
  toggleCameraFavoriteId,
  writeCameraFavoriteIds,
} from "@/lib/camera-favorites";

type CameraFavoriteLike = {
  sourceId?: string | null;
  id?: string | null;
};

const CHANGE_EVENT = "nomecontroles:favorites:cameras";

export function useCameraFavorites() {
  const [favoriteIds, setFavoriteIds] = useState<string[]>([]);

  useEffect(() => {
    const sync = () => setFavoriteIds(readCameraFavoriteIds(window.localStorage));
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
    const id = getCameraFavoriteId(camera);
    if (!id || typeof window === "undefined") return;
    const next = toggleCameraFavoriteId(readCameraFavoriteIds(window.localStorage), id);
    writeCameraFavoriteIds(next, window.localStorage);
    setFavoriteIds(next);
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }, []);

  const isFavorite = useCallback(
    (camera: CameraFavoriteLike | null | undefined) => {
      const id = getCameraFavoriteId(camera);
      return isCameraFavorite(favoriteIds, id);
    },
    [favoriteIds],
  );

  return { favoriteIds, isFavorite, toggleFavorite, getCameraFavoriteId };
}
