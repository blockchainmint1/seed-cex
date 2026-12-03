import * as React from "react";
import { Layout, P } from "../components";

export type MemberMessageProps = { subject: string; message: string };

export function MemberMessageEmail(p: MemberMessageProps) {
  return <Layout preview={p.message.slice(0, 140)} eyebrow="Message from Seeds" title={p.subject} footer="transactional">
    <P>{p.message.split("\n").map((line, i) => <React.Fragment key={i}>{i > 0 ? <br /> : null}{line}</React.Fragment>)}</P>
    <P muted>The Seeds team</P>
  </Layout>;
}