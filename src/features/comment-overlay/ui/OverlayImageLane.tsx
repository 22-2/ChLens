import "./OverlayImageLane.css";

import type { CSSProperties } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createLogger } from "src/app/logger";
import { toViewerImageUrl } from "src/core/util/url-media";
import { ExternalImage } from "src/features/media/ui/ExternalImage";
import { copyText } from "src/view/browser/utils/clipboard";

import { commentIdentity } from "../domain";
import type { CommentCandidate } from "../domain/comment-types";

export const COMMENT_OVERLAY_IMAGE_REFERENCE_WIDTH = 600;
export const COMMENT_OVERLAY_IMAGE_REFERENCE_HEIGHT = 800;
export const COMMENT_OVERLAY_IMAGE_HEIGHT = 300;
export const COMMENT_OVERLAY_IMAGE_BOTTOM_PADDING = 10;
export const COMMENT_OVERLAY_IMAGE_TRAVEL_SECONDS = 6;
export const COMMENT_OVERLAY_IMAGE_LOAD_TIMEOUT_MILLISECONDS = 15_000;
const MAX_IMAGE_QUEUE_SIZE = 64;
const IMAGE_GAP_RATIO = 0.1;
const logger = createLogger("comment-overlay");

interface OverlayImage {
  key: string;
  url: string;
  asciiArtText?: string;
}

interface ImageQueue {
  waiting: readonly OverlayImage[];
  active: readonly OverlayImage[];
  latestKey: string | null;
  latestDelay: number | null;
  latestReadyAt: number | null;
}

interface OverlayImageLaneProps {
  comments: readonly CommentCandidate[];
  stageWidth: number;
  imageScale: number;
  imageOpacity: number;
  playing: boolean;
}

/** 画像は下部の専用レーンへ集め、テキストコメントと独立して順番に流す。 */
export function OverlayImageLane({
  comments,
  stageWidth,
  imageScale,
  imageOpacity,
  playing,
}: OverlayImageLaneProps) {
  const [queue, setQueue] = useState<ImageQueue>({
    waiting: [],
    active: [],
    latestKey: null,
    latestDelay: 0,
    latestReadyAt: null,
  });
  const seenImages = useRef(new Set<string>());
  const seenOrder = useRef<string[]>([]);
  const pausedAt = useRef<number | null>(playing ? null : Date.now());
  const pausedDuration = useRef(0);
  const playbackTime = useCallback(() => {
    const now = Date.now();
    return (pausedAt.current ?? now) - pausedDuration.current;
  }, []);

  useEffect(() => {
    if (!playing && pausedAt.current == null) pausedAt.current = Date.now();
    if (playing && pausedAt.current != null) {
      pausedDuration.current += Date.now() - pausedAt.current;
      pausedAt.current = null;
    }
  }, [playing]);

  // 表示中の画像は入力から消えても（シーク後でも）流し切るため、重複判定から外さない。
  const activeKeys = queue.active.map((image) => image.key).join("\n");

  useEffect(() => {
    const additions: OverlayImage[] = [];
    const inputKeys = new Set<string>();
    const activeKeySet = new Set(activeKeys === "" ? [] : activeKeys.split("\n"));
    for (const comment of comments) {
      const identity = commentIdentity(comment);
      if (comment.asciiArtImageUrl) {
        const key = `${identity}:ascii-art`;
        inputKeys.add(key);
        if (!seenImages.current.has(key)) {
          seenImages.current.add(key);
          seenOrder.current.push(key);
          additions.push({ key, url: comment.asciiArtImageUrl, asciiArtText: comment.text });
        }
      }
      for (const [index, url] of (comment.imageUrls ?? []).entries()) {
        const key = `${identity}:${index}:${url}`;
        inputKeys.add(key);
        if (seenImages.current.has(key)) continue;
        seenImages.current.add(key);
        seenOrder.current.push(key);
        additions.push({ key, url: toViewerImageUrl(url) ?? url });
      }
    }
    // 過去実況のシークで入力から消えた待機画像は捨てる。表示中の画像とその重複判定は維持する。
    seenOrder.current = seenOrder.current.filter((key) => {
      if (inputKeys.has(key) || activeKeySet.has(key)) return true;
      seenImages.current.delete(key);
      return false;
    });
    while (seenOrder.current.length > MAX_IMAGE_QUEUE_SIZE * 4) {
      const expired = seenOrder.current.shift();
      if (expired) seenImages.current.delete(expired);
    }
    // 再生中の画像を保持し、あふれた場合は待機分だけを間引く。
    // oxlint-disable-next-line react/set-state-in-effect -- 外部の実況入力を待ち行列へ同期する。
    setQueue((current) => {
      const retained = current.waiting.filter((image) => inputKeys.has(image.key));
      if (additions.length === 0) {
        return retained.length === current.waiting.length
          ? current
          : { ...current, waiting: retained };
      }
      const next = [...retained, ...additions];
      if (current.active.length === 0 && current.waiting.length === 0) {
        return {
          active: [next[0]],
          waiting: next.slice(1, MAX_IMAGE_QUEUE_SIZE + 1),
          latestKey: next[0].key,
          latestDelay: null,
          latestReadyAt: null,
        };
      }
      return { ...current, waiting: next.slice(-MAX_IMAGE_QUEUE_SIZE) };
    });
  }, [activeKeys, comments]);

  const hasWaiting = queue.waiting.length > 0;
  useEffect(() => {
    if (!hasWaiting || queue.latestDelay == null) return;
    if (!playing) return;
    // 先頭が完全に退出する6秒を待たず、後端が入ったら次を出す。
    // 共通の速度と画像幅に基づく間隔にして、隣の画像が重ならないようにする。
    const delay = Math.max(
      0,
      queue.latestDelay - (playbackTime() - (queue.latestReadyAt ?? playbackTime())),
    );
    const timer = setTimeout(() => {
      setQueue((current) => {
        const next = current.waiting[0];
        if (!next || current.latestKey !== queue.latestKey) return current;
        return {
          waiting: current.waiting.slice(1),
          active: [...current.active, next],
          latestKey: next.key,
          latestDelay: null,
          latestReadyAt: null,
        };
      });
    }, delay);
    return () => clearTimeout(timer);
  }, [playing, hasWaiting, queue.latestKey, queue.latestDelay, queue.latestReadyAt, playbackTime]);

  const handleReady = useCallback(
    (key: string, delay: number) => {
      const now = playbackTime();
      setQueue((current) =>
        current.latestKey === key
          ? { ...current, latestDelay: delay, latestReadyAt: now }
          : current,
      );
    },
    [playbackTime],
  );
  const handleDone = useCallback(
    (key: string) => {
      const now = playbackTime();
      setQueue((current) => ({
        ...current,
        active: current.active.filter((image) => image.key !== key),
        // 読み込み失敗は間隔を待たず次を取得する。完了後なら通常の間隔を維持する。
        latestDelay:
          current.latestKey === key && current.latestDelay == null ? 0 : current.latestDelay,
        latestReadyAt:
          current.latestKey === key && current.latestDelay == null ? now : current.latestReadyAt,
      }));
    },
    [playbackTime],
  );

  if (queue.active.length === 0) return null;
  const imageHeight = Math.max(1, Math.round(COMMENT_OVERLAY_IMAGE_HEIGHT * imageScale));
  // 正方形画像の移動時間は従来どおり6秒。幅が違っても速度は揃える。
  const speed = (Math.max(1, stageWidth) + imageHeight) / COMMENT_OVERLAY_IMAGE_TRAVEL_SECONDS;
  return (
    <div
      className="comment-overlay-image-lane"
      data-testid="comment-overlay-image-lane"
      style={{
        bottom: `${COMMENT_OVERLAY_IMAGE_BOTTOM_PADDING * imageScale}px`,
        height: `${imageHeight}px`,
      }}
    >
      {queue.active.map((image) => (
        <FlowingImage
          key={image.key}
          image={image}
          height={imageHeight}
          stageWidth={stageWidth}
          speed={speed}
          opacity={imageOpacity}
          playing={playing}
          onReady={handleReady}
          onDone={handleDone}
        />
      ))}
    </div>
  );
}

function FlowingImage({
  image,
  height,
  stageWidth,
  speed,
  opacity,
  playing,
  onReady,
  onDone,
}: {
  image: OverlayImage;
  height: number;
  stageWidth: number;
  speed: number;
  opacity: number;
  playing: boolean;
  onReady: (key: string, delay: number) => void;
  onDone: (key: string) => void;
}) {
  const [dimensions, setDimensions] = useState<{ width: number; height: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const ready = dimensions != null || (failed && image.asciiArtText != null);
  const width = Math.max(
    1,
    Math.round(height * (dimensions ? dimensions.width / dimensions.height : 1)),
  );
  useEffect(() => {
    if (ready) return;
    const timer = setTimeout(() => {
      logger.error("コメントOverlayの画像取得が終わらないため、次の画像へ進みます:", image.key);
      onDone(image.key);
    }, COMMENT_OVERLAY_IMAGE_LOAD_TIMEOUT_MILLISECONDS);
    return () => clearTimeout(timer);
  }, [image.key, onDone, ready]);

  const style = {
    left: "100%",
    width: `${width}px`,
    height: `${height}px`,
    "--comment-overlay-image-exit-translate": `-${stageWidth + width}px`,
    animationDuration: `${(stageWidth + width) / speed}s`,
    animationPlayState: playing && ready ? "running" : "paused",
    visibility: ready ? "visible" : "hidden",
    opacity,
  } as CSSProperties;
  const complete = (event: React.AnimationEvent<HTMLElement>) => {
    if (event.target === event.currentTarget) onDone(image.key);
  };
  const copyAsciiArt = (event: React.MouseEvent<HTMLElement>) => {
    event.preventDefault();
    void copyText(image.asciiArtText ?? "").catch((error: unknown) => {
      logger.error("AAコメントのコピーに失敗しました:", error);
    });
  };
  if (failed && image.asciiArtText != null) {
    return (
      <pre
        className="comment-overlay-image-lane__fallback"
        data-testid="comment-overlay-aa-fallback"
        data-image-key={image.key}
        style={style}
        onAnimationEnd={complete}
        onContextMenu={copyAsciiArt}
      >
        {image.asciiArtText}
      </pre>
    );
  }
  return (
    <ExternalImage
      className="comment-overlay-image-lane__image"
      data-testid={
        image.asciiArtText != null ? "comment-overlay-aa-image" : "comment-overlay-image"
      }
      data-image-key={image.key}
      src={image.url}
      alt={image.asciiArtText ?? ""}
      title={image.asciiArtText != null ? "右クリックでAA本文をコピー" : undefined}
      width={width}
      height={height}
      // Overlayはクリックを透過するため、手動取得設定でも画像を自動取得する。
      manualLoad={false}
      loading="eager"
      decoding="async"
      style={style}
      onAnimationEnd={complete}
      onContextMenu={image.asciiArtText == null ? undefined : copyAsciiArt}
      onError={() => {
        if (image.asciiArtText != null) {
          setFailed(true);
          onReady(image.key, ((height * (1 + IMAGE_GAP_RATIO)) / speed) * 1000);
          return;
        }
        logger.error("コメントOverlayの画像を取得できませんでした:", image.url);
        onDone(image.key);
      }}
      onLoad={(event) => {
        const { naturalWidth, naturalHeight } = event.currentTarget;
        if (naturalWidth <= 0 || naturalHeight <= 0) return;
        setDimensions({ width: naturalWidth, height: naturalHeight });
        const loadedWidth = Math.max(1, Math.round((height * naturalWidth) / naturalHeight));
        onReady(image.key, ((loadedWidth + height * IMAGE_GAP_RATIO) / speed) * 1000);
      }}
    />
  );
}
