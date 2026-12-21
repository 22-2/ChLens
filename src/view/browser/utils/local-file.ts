/**
 * OSのファイル選択を開き、選ばれたファイルを選択順に返す。
 * キャンセルや選択なしは空配列で返し、呼び出し側で何もしない判定に使えるようにする。
 */
function pickLocalFiles(accept: string, multiple: boolean, directory = false): Promise<File[]> {
  if (typeof document === "undefined" || !document.body) {
    return Promise.reject(new Error("ファイル選択を開ける画面がありません"));
  }

  const input = document.createElement("input");
  input.type = "file";
  input.accept = accept;
  input.multiple = multiple;
  // フォルダを選ばせると、中のファイルがすべて webkitRelativePath つきで返る。
  input.webkitdirectory = directory;
  input.hidden = true;

  return new Promise<File[]>((resolve) => {
    let settled = false;
    const settle = (files: File[]): void => {
      if (settled) {
        return;
      }
      settled = true;
      input.remove();
      resolve(files);
    };

    input.addEventListener("change", () => settle(Array.from(input.files ?? [])), { once: true });
    // cancelイベントは、ファイルを選ばずOSの選択画面を閉じた場合にも発火する。
    input.addEventListener("cancel", () => settle([]), { once: true });
    document.body.append(input);
    input.click();
  });
}

/**
 * OSのファイル選択を開き、選ばれたファイルを1つ返す。
 * キャンセルや選択なしは null で返し、呼び出し側で何もしない判定に使えるようにする。
 */
export async function selectLocalFile(accept: string): Promise<File | null> {
  const files = await pickLocalFiles(accept, false);
  return files[0] ?? null;
}

/**
 * OSのファイル選択を複数選択可能な状態で開き、選ばれたファイルをすべて返す。
 * キャンセルや選択なしは空配列で返す。
 */
export function selectLocalFiles(accept: string): Promise<File[]> {
  return pickLocalFiles(accept, true);
}

/**
 * OSのフォルダ選択を開き、選ばれたフォルダの中のファイルをすべて返す。
 * 各ファイルの `webkitRelativePath` は、選んだフォルダ名から始まる相対パスになる。
 * キャンセルや空のフォルダは空配列で返す。
 */
export function selectLocalDirectoryFiles(): Promise<File[]> {
  return pickLocalFiles("", true, true);
}
