import { router, Stack, useLocalSearchParams } from 'expo-router';
import { CameraStudio } from '@/camera/CameraStudio';
import { CameraBoundary } from '@/camera/CameraBoundary';
import { markBack } from '@/ui/backClaim';
import { useMatch } from '@/store/matches';
import { Button, Empty, Screen } from '@/ui/kit';

function Camera() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const match = useMatch(id);
  if (!match) {
    return (
      <Screen>
        <Empty emoji="🔎" title="Match not found" text="Create a match first, then open the camera." />
        <Button title="My matches" onPress={()=>router.replace('/matches')}/>
      </Screen>
    );
  }
  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <CameraBoundary onBack={() => { markBack(); router.back(); }}>
        <CameraStudio match={match} />
      </CameraBoundary>
    </>
  );
}

/**
 * 44C: identity keying. A param swap reuses this route's component, so
 * the previous identity's open sheets, drafts, busy claims and armed
 * picks carried into the new one (43C keyed the panels inside the
 * match/remote screens; the screens themselves were still unkeyed).
 * Keying by the route param remounts clean on a swap and only then.
 */
export default function CameraRoute() {
  const params = useLocalSearchParams<{ id?: string }>();
  return <Camera key={params.id ?? ''} />;
}
