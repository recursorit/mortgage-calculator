import { createElement as h } from 'react';
import { Document, Page, StyleSheet, Text, View } from '@react-pdf/renderer';
import {
  dateText,
  estimateNotice,
  reportCards,
} from '../lib/brokerReportFields.ts';
import type { BrokerReport } from '../lib/brokerSchema.ts';

const styles = StyleSheet.create({
  page: {
    padding: 42,
    color: '#122b29',
    backgroundColor: '#ffffff',
    fontFamily: 'Helvetica',
    fontSize: 9,
  },
  name: { color: '#22665a', fontSize: 11, marginBottom: 7 },
  title: { fontFamily: 'Helvetica-Bold', fontSize: 25, marginBottom: 8 },
  subtitle: { marginBottom: 24, color: '#365a56' },
  row: { flexDirection: 'row', gap: 14, marginBottom: 20 },
  card: {
    flex: 1,
    minWidth: 0,
    padding: 12,
    border: '1px solid #ccdcda',
    borderRadius: 7,
  },
  heading: { fontFamily: 'Helvetica-Bold', fontSize: 13, marginBottom: 10 },
  hero: { backgroundColor: '#edf6f3', padding: 8, marginBottom: 6 },
  value: { fontFamily: 'Helvetica-Bold', fontSize: 15, marginTop: 4 },
  missing: { color: '#77571b', marginTop: 4, fontSize: 8 },
  detail: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
    borderBottom: '0.5px solid #ccdcda',
    paddingVertical: 5,
  },
  detailLabel: { flex: 1 },
  detailValue: { flex: 1, textAlign: 'right' },
  footer: { color: '#365a56', lineHeight: 1.35 },
});
export function documentFor(report: BrokerReport, created: number) {
  const title =
    report.kind === 'buyer' ? 'Buyer comparison' : 'Seller net sheet';
  const b = report.branding;
  const cards = reportCards(report).map((card, i) => {
    const highlights = card.highlights.map((entry) =>
      h(
        View,
        { style: styles.hero, key: entry.label },
        h(Text, {}, entry.label),
        h(Text, { style: styles.value }, entry.value),
        entry.missing.length > 0
          ? h(
              Text,
              { style: styles.missing },
              'Incomplete: ' + entry.missing.join(', '),
            )
          : null,
      ),
    );
    const details = card.details.map(([label, value]) =>
      h(
        View,
        { style: styles.detail, key: label },
        h(Text, { style: styles.detailLabel }, label),
        h(Text, { style: styles.detailValue }, value),
      ),
    );
    return h(
      View,
      { style: styles.card, key: i },
      h(Text, { style: styles.heading }, card.label),
      ...highlights,
      ...details,
    );
  });
  const page = h(
    Page,
    { size: 'LETTER', style: styles.page },
    h(Text, { style: styles.name }, b.brokerage),
    h(Text, { style: styles.title }, title),
    h(
      Text,
      { style: styles.subtitle },
      [b.agent, b.email, dateText(created)].filter(Boolean).join('  |  '),
    ),
    h(View, { style: styles.row }, ...cards),
    h(Text, { style: styles.footer }, estimateNotice),
  );
  return h(Document, { title }, page);
}
