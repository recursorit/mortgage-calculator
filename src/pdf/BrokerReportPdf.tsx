import { pdf } from '@react-pdf/renderer';
import { documentFor } from './BrokerReportDocument';
import type { BrokerReport } from '../lib/brokerSchema';

export async function downloadBrokerPdf(report: BrokerReport, created: number) {
  const document = documentFor(report, created);
  const blob = await pdf(document).toBlob();
  const url = URL.createObjectURL(blob);
  const a = window.document.createElement('a');
  a.href = url;
  a.download =
    report.kind === 'buyer' ? 'buyer-comparison.pdf' : 'seller-net-sheet.pdf';
  window.document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
