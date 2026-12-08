import PipelineClient from '../../../components/PipelineClient';

// A thin server component so this route keeps a real <title>; everything
// below it renders and fetches in the browser.
export const metadata = { title: 'Pipeline — Shree Consultancy Admin' };

export default function Page() {
  return <PipelineClient />;
}
