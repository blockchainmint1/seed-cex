import * as React from "react";
import { Column, Link, Row, Section, Text } from "@react-email/components";
import { C, Cta, Layout, Note, P } from "../components";
import { previewText, type Block, type Line } from "../compose";

export type AnnouncementProps = {
  subject: string;
  eyebrow: string;
  blocks: Block[];
  button?: { label: string; url: string };
  /** class = people with a seat (no unsubscribe); news = subscribers (always carries unsubscribe). */
  kind: "class" | "news";
  unsubscribeUrl?: string;
  coinUpdates?: boolean;
  /** An account notice to members (e.g. the PIN reset): security footer, never an unsubscribe link. */
  account?: boolean;
};

function Spans({ line }: { line: Line }) {
  return <>{line.map((s, i) => s.href
    ? <Link key={i} href={s.href} style={{ color: C.greenDeep, textDecoration: "underline", fontWeight: 600 }}>{s.text}</Link>
    : s.bold ? <strong key={i} style={{ fontWeight: 700 }}>{s.text}</strong> : <React.Fragment key={i}>{s.text}</React.Fragment>)}</>;
}
function Lines({ lines }: { lines: Line[] }) {
  return <>{lines.map((l, i) => <React.Fragment key={i}>{i ? <br /> : null}<Spans line={l} /></React.Fragment>)}</>;
}

/** An announcement an admin writes in Admin → Communication. Text only; React escapes everything. */
export function AnnouncementEmail(p: AnnouncementProps) {
  return (
    <Layout preview={previewText(p.blocks) || p.subject} eyebrow={p.eyebrow} title={p.subject} footer={p.account ? "security" : p.coinUpdates ? "coin" : p.kind} {...(p.unsubscribeUrl ? { unsubscribeUrl: p.unsubscribeUrl } : {})}>
      {p.blocks.map((b, i) => {
        if (b.t === "h") return <Text key={i} style={{ margin: "8px 0 8px", fontSize: 18, lineHeight: "26px", fontWeight: 700, color: C.forest }}>{b.text}</Text>;
        if (b.t === "note") return <Note key={i}><Lines lines={b.lines} /></Note>;
        if (b.t === "ul") return (
          <Section key={i} style={{ margin: "0 0 20px", border: `1px solid ${C.line}`, borderRadius: 12, backgroundColor: "#FFFFFF", padding: "6px 20px" }}>
            {b.items.map((it, j) => (
              <Row key={j} style={{ borderTop: j === 0 ? 0 : `1px solid ${C.ivory200}` }}>
                <Column style={{ width: 22, verticalAlign: "top", padding: "12px 0" }}>
                  <Text style={{ margin: "7px 0 0", width: 8, height: 8, lineHeight: "8px", fontSize: 1, borderRadius: 4, backgroundColor: C.green }}>&nbsp;</Text>
                </Column>
                <Column style={{ verticalAlign: "top", padding: "12px 0" }}>
                  <Text style={{ margin: 0, fontSize: 15, lineHeight: "22px", color: C.forest }}><Spans line={it} /></Text>
                </Column>
              </Row>
            ))}
          </Section>
        );
        return <P key={i}><Lines lines={b.lines} /></P>;
      })}
      {p.button ? <Cta href={p.button.url}>{p.button.label}</Cta> : null}
    </Layout>
  );
}
