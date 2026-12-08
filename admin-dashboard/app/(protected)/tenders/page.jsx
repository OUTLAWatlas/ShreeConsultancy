import TenderInbox from '../../../components/TenderInbox';

// A thin server component so this route keeps a real <title>; everything
// below it renders and fetches in the browser.
export const metadata = { title: 'Tender Inbox — Shree Consultancy Admin' };

export default function Page() {
  return <TenderInbox />;
}
