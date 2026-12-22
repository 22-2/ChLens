const ENTRY_PATH = "view/index.html";

/**
 * プレビューのルートへのアクセスなら、画面の入口への移動先を返す。それ以外は null。
 * `?q=` などの指定は、入口を直接開いたときと同じように引き継ぐ。
 */
export function resolvePreviewEntryRedirect(requestUrl: string, base: string): string | null {
  const queryStart = requestUrl.indexOf("?");
  const pathname = queryStart < 0 ? requestUrl : requestUrl.slice(0, queryStart);
  const query = queryStart < 0 ? "" : requestUrl.slice(queryStart);
  if (pathname !== base && pathname !== `${base}index.html`) return null;
  return `${base}${ENTRY_PATH}${query}`;
}

/**
 * ローカルのプレビューで、ルートを開いたときに画面の入口へ移動させる。
 * 入口は拡張機能と同じ view/index.html に置くため、起動時に表示されるルートのURLには
 * ページがなく404になる。出力の構成は変えず、プレビューのサーバーだけで補う。
 */
export function webPreviewEntryPlugin(base: string = "/") {
  return {
    name: "chlens-web-preview-entry",
    configurePreviewServer(server: import("vite").PreviewServer) {
      server.middlewares.use((request, response, next) => {
        const location = resolvePreviewEntryRedirect(request.url ?? "", base);
        if (location === null) {
          next();
          return;
        }
        response.writeHead(302, { location }).end();
      });
    },
  };
}
