import type { IRes } from "src/service-container/interfaces";

import { ResDateDivider } from "./ResDateDivider";
import { ResItem, type ResItemProps } from "./ResItem";

export default { title: "ChLens/スレッド/ResItem" };

const baseRes: IRes = {
  num: 18,
  name: "名無しさん",
  mail: "",
  date: "2026/10/26(月) 12:34:56.78",
  id: "AbCdEf123456",
  message: "スレッド表示の基本となるレスです。本文の行間や名前、日時を確認できます。",
};

const handlers: Omit<
  ResItemProps,
  "res" | "idPos" | "idCount" | "repCount" | "miniAa" | "isOwn" | "isReplyToOwn"
> = {
  messageProtocol: "https:",
  onIdClick: () => {},
  onRepClick: () => {},
  onUrlClick: () => true,
  onUrlContextMenu: () => true,
  onAnchorClick: () => {},
  onAnchorHover: () => {},
  onAnchorLeave: () => {},
  onContextMenu: () => {},
  isImageBlurred: false,
  imageBlurRadius: 4,
};

function Response({
  res,
  idCount = 2,
  repCount = 3,
  miniAa = false,
  isOwn = false,
  isReplyToOwn = false,
  ...props
}: {
  res: IRes;
  idCount?: number;
  repCount?: number;
  miniAa?: boolean;
  isOwn?: boolean;
  isReplyToOwn?: boolean;
} & Partial<ResItemProps>) {
  return (
    <div className="storybook-demo">
      <ResItem
        {...handlers}
        {...props}
        res={res}
        idPos={1}
        idCount={idCount}
        repCount={repCount}
        miniAa={miniAa}
        isOwn={isOwn}
        isReplyToOwn={isReplyToOwn}
      />
    </div>
  );
}

export function Default() {
  return <Response res={baseRes} />;
}

export function OwnResponse() {
  return <Response res={{ ...baseRes, num: 19, message: "自分が投稿したレスです。" }} isOwn />;
}

export function ReplyToOwn() {
  return (
    <Response
      res={{ ...baseRes, num: 20, message: "自分のレスに向けられた返信です。" }}
      isReplyToOwn
    />
  );
}

export function NgResponse() {
  return (
    <Response
      res={{
        ...baseRes,
        num: 21,
        message: "NG対象の本文は、表示を選ぶまで隠されます。",
        ng: { type: "Body", ruleDescription: "本文に『NG対象』を含む" },
      }}
      repCount={0}
    />
  );
}

export function NewLiveResponse() {
  return (
    <Response
      res={{ ...baseRes, num: 22, message: "実況中に新しく届いたレスです。", isNew: true }}
      animateEntry
      repCount={1}
    />
  );
}

export function AsciiArt() {
  return (
    <Response
      res={{
        ...baseRes,
        num: 23,
        id: undefined,
        message: "　∧＿∧\n（　´∀｀）\n（　　　　）",
        isAA: true,
      }}
      miniAa
      idCount={0}
      repCount={0}
    />
  );
}

// コンパクト表示: メタ情報を左カラムに寄せ、返信先を1行にする。通常表示と見比べるため並べる。
export function Compact() {
  const target: IRes = {
    num: 17,
    name: "名無しさん",
    mail: "",
    date: "2026/10/26(月) 12:30:00.00",
    id: "ZyXwVu987654",
    message: "返信先のレスです。長い本文は1行に収まらない分を省略して表示します。".repeat(3),
  };
  const reply: IRes = {
    ...baseRes,
    message:
      "&gt;&gt;17<br>返信のレスです。本文の先頭にある返信先のアンカー行は省かれます。<br>2行目です。",
  };
  const resMap = new Map<number, IRes>([
    [17, target],
    [18, reply],
  ]);
  return (
    <div className="storybook-demo">
      <ResItem
        {...handlers}
        res={target}
        idPos={1}
        idCount={2}
        repCount={1}
        miniAa={false}
        isOwn={false}
        isReplyToOwn={false}
        resMap={resMap}
        compact
      />
      <ResItem
        {...handlers}
        res={reply}
        idPos={2}
        idCount={2}
        repCount={0}
        miniAa={false}
        isOwn={false}
        isReplyToOwn={false}
        resMap={resMap}
        compact
      />
      <ResItem
        {...handlers}
        res={{
          ...baseRes,
          num: 19,
          name: "テスト太郎 ◆abcDEF",
          message: "コテハンの名前は左カラムに残ります。",
        }}
        idPos={1}
        idCount={1}
        repCount={0}
        miniAa={false}
        isOwn={false}
        isReplyToOwn={false}
        compact
      />
    </div>
  );
}

// コンパクト表示のバッジと返信数。行の高さが変わらず、IDと返信数が縦にそろうことを確認する。
export function CompactBadges() {
  const resMap = new Map<number, IRes>([[42, { ...baseRes, num: 42 }]]);
  const props = {
    ...handlers,
    idPos: 1,
    idCount: 2,
    repCount: 0,
    miniAa: false,
    isOwn: false,
    isReplyToOwn: false,
    compact: true,
    resMap,
  };
  const short: IRes = { ...baseRes, name: "", message: "一行のレスです。" };
  const reply = "&gt;&gt;42<br>返信先の要約が付くレスです。";
  const ng = { type: "Body", ruleDescription: "本文に『NG対象』を含む" };
  return (
    <div className="storybook-demo">
      <ResItem {...props} res={{ ...short, num: 42 }} idCount={1} repCount={1} />
      <ResItem {...props} res={{ ...short, num: 43 }} isOwn />
      <ResItem
        {...props}
        res={{ ...short, num: 1044, name: "案内人" }}
        repCount={12}
        isReplyToOwn
      />
      <ResItem {...props} res={{ ...short, num: 1045, message: reply }} repCount={5} isReplyToOwn />
      <ResItem {...props} res={{ ...short, num: 1046, ng }} repCount={2} ngRevealed />
      <ResItem {...props} res={{ ...baseRes, num: 1047, name: "" }} idCount={1} isOwn />
      <ResItem {...props} res={{ ...short, num: 1048, id: undefined }} />
    </div>
  );
}

// コンパクト表示の日付の区切り行。レスごとの日付は省き、日付が変わる位置にだけ置く。
export function CompactDateDivider() {
  const props = {
    ...handlers,
    idPos: 1,
    idCount: 1,
    repCount: 0,
    miniAa: false,
    isOwn: false,
    isReplyToOwn: false,
    compact: true,
  };
  return (
    <div className="storybook-demo">
      <ResDateDivider date="2026/10/26(月)" />
      <ResItem {...props} res={{ ...baseRes, num: 30, date: "2026/10/26(月) 23:59:58.12" }} />
      <ResDateDivider date="2026/10/27(火)" />
      <ResItem {...props} res={{ ...baseRes, num: 31, date: "2026/10/27(火) 00:00:03.45" }} />
    </div>
  );
}
