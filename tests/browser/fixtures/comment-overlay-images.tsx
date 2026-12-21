import { createRoot } from "react-dom/client";
import { OverlayImageLane } from "src/features/comment-overlay/ui/OverlayImageLane";
import { container } from "src/service-container";

container.config = {
  get: () => null,
  getAll: () => ({}),
  set: () => {},
  ready: (callback) => callback(),
};
container.message = { on: () => {}, off: () => {}, send: () => {} };

createRoot(document.getElementById("root")!).render(
  <div style={{ position: "relative", width: 800, height: 400 }}>
    <OverlayImageLane
      comments={[
        {
          responseNumber: 1,
          author: "名無し",
          text: "画像",
          imageUrls: ["https://example.test/one.png", "https://example.test/two.png"],
        },
      ]}
      stageWidth={800}
      imageScale={1}
      imageOpacity={1}
      playing
    />
  </div>,
);
