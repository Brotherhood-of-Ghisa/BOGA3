import { BenchAngleScreen } from '@/components/bench-angle/bench-angle-screen';
import { TabOwnedPage } from '@/components/navigation/tab-owned-page';

export default function BenchAngleRoute() {
  return (
    <TabOwnedPage>
      <BenchAngleScreen />
    </TabOwnedPage>
  );
}
