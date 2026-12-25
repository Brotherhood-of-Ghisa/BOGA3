import { Stack } from 'expo-router';
import { useMemo } from 'react';

import { useHeaderStyleOptions } from '@/components/navigation/header-style';
import { useAuth } from '@/src/auth';
import { useRootRouteAccess } from '@/src/navigation/root-route-access';
import { isUiGalleryAllowed } from '@/src/utils/isUiGalleryAllowed';

/**
 * Arrow-only native back affordance on every detail screen. No custom
 * `headerBackTitle`: react-native-screens then builds a custom back item that
 * ignores the display mode and morphs its label in during the push. The
 * hidden back label (still read by VoiceOver) is the previous screen's title,
 * so the headerless `(tabs)` group is titled "Back" rather than "(tabs)".
 */
const ROOT_STACK_SCREEN_OPTIONS = {
  headerBackButtonDisplayMode: 'minimal',
  orientation: 'portrait',
} as const;

/**
 * The summary after Finish ends the workout rather than drilling into it, so
 * it fades in over the tabs (and out to Progress) instead of sliding.
 */
export const completedSessionOptions = ({ route }: { route: { params?: object } }) =>
  (route.params as { presentation?: unknown } | undefined)?.presentation === 'completion'
    ? ({ animation: 'fade' } as const)
    : {};

/**
 * The root stack. Every root route is declared here under exactly one
 * `Stack.Protected` group, and `useRootRouteAccess` enables one access level at a
 * time: `sign-in`, the first-sync block (`sync-setup`), or the app. When the level
 * changes, the routes of the old level leave the stack and the router lands on the
 * first route still declared, so group order matters: `index` leads the app group,
 * and the dev/test harness comes last so it is never where the router lands.
 *
 * The navigator is never unmounted to gate access (expo-router 57 reverts the route
 * when it is). A route file left out of this list would be appended unprotected;
 * `root-stack-routes.test.ts` fails when one is.
 */
export function RootStack() {
  const access = useRootRouteAccess();
  const { isConfigured } = useAuth();
  const headerStyle = useHeaderStyleOptions();
  const screenOptions = useMemo(() => ({ ...ROOT_STACK_SCREEN_OPTIONS, ...headerStyle }), [headerStyle]);

  return (
    <Stack screenOptions={screenOptions}>
      {/* An unconfigured build still opens sign-in directly to show why it is disabled. */}
      <Stack.Protected guard={access === 'sign-in' || !isConfigured}>
        <Stack.Screen name="sign-in" options={{ headerShown: false }} />
      </Stack.Protected>
      <Stack.Protected guard={access === 'sync-setup'}>
        <Stack.Screen name="sync-setup" options={{ headerShown: false }} />
      </Stack.Protected>
      <Stack.Protected guard={access === 'app'}>
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="(tabs)" options={{ headerShown: false, title: 'Back' }} />
        <Stack.Screen name="exercise-history" />
        {/* More's destinations that keep the tab bar (`TabOwnedPage`). */}
        <Stack.Screen name="exercise-catalog" options={{ title: 'Exercises' }} />
        <Stack.Screen name="settings" options={{ title: 'Settings' }} />
        <Stack.Screen name="tools" options={{ title: 'Tools' }} />
        <Stack.Screen name="bench-angle" options={{ title: 'Bench angle' }} />
        {/* All notes keep the tab bar; one exercise's replaces this title with `<name> notes`. */}
        <Stack.Screen name="notes" options={{ title: 'Notes' }} />
        {/* The subject's name replaces this title once it resolves. */}
        <Stack.Screen name="progress-history" options={{ title: 'History' }} />
        <Stack.Screen name="rm-curve" options={{ title: 'RM curve' }} />
        <Stack.Screen name="year-in-review" options={{ title: 'Year in review' }} />
        {/* Draws its own top bar (`Stack.Screen` options in the screen). */}
        <Stack.Screen name="completed-session/[sessionId]" options={completedSessionOptions} />
        <Stack.Screen name="sessions" options={{ title: 'Sessions' }} />
        <Stack.Screen name="planner" options={{ title: 'Planner' }} />
        <Stack.Screen name="session-plan/new" options={{ title: 'New session plan' }} />
        <Stack.Screen name="session-plan/[planId]" options={{ title: 'Plan' }} />
        <Stack.Screen name="programme/new" options={{ title: 'New programme' }} />
        <Stack.Screen name="programme/[programmeId]" options={{ title: 'Programme' }} />
        <Stack.Screen name="profile" options={{ title: 'Profile' }} />
        <Stack.Screen
          name="connected-agents"
          options={{ title: 'Connected agents' }}
        />
        <Stack.Screen name="dev-logs" options={{ title: 'Logs' }} />
        {/* The editor replaces this title with `Edit "<name>"` or its caller's once loaded. */}
        <Stack.Screen name="exercise-edit" options={{ title: 'Edit exercise' }} />
        <Stack.Screen name="exercise-link" options={{ title: 'Link exercise' }} />
        <Stack.Screen name="exercise-share" options={{ title: 'Shared exercise' }} />
        <Stack.Screen name="body-weight" options={{ title: 'Bodyweight' }} />
        <Stack.Screen name="injuries" options={{ title: 'Injuries' }} />
        {/* Settings' sub pages, one per Settings row. */}
        <Stack.Screen name="settings-rest-timer" options={{ title: 'Rest timer' }} />
        <Stack.Screen name="settings-progress" options={{ title: 'Progress' }} />
        <Stack.Screen name="settings-recovery" options={{ title: 'Recovery' }} />
        <Stack.Screen name="settings-sprites" options={{ title: 'Sprites' }} />
        <Stack.Screen name="settings-sprites-character" options={{ title: 'Customise' }} />
        {/* The colour page replaces this title with its part's name. */}
        <Stack.Screen name="settings-sprites-colour" options={{ title: 'Colour' }} />
        <Stack.Screen name="settings-sprites-showcase" options={{ title: 'Animation showcase' }} />
        <Stack.Screen name="settings-muscles" options={{ title: 'Muscles' }} />
        <Stack.Screen name="settings-muscle-targets" options={{ title: 'Per muscle targets' }} />
        <Stack.Screen name="settings-muscle-list" options={{ title: 'Muscles' }} />
        {/* The muscle's page and the editor replace these titles with a name once loaded. */}
        <Stack.Screen name="settings-muscle" options={{ title: 'Muscle' }} />
        <Stack.Screen name="settings-combined-muscles" options={{ title: 'Combined muscles' }} />
        <Stack.Screen name="settings-combined-muscle" options={{ title: 'Combined muscle' }} />
        <Stack.Screen name="settings-effort" options={{ title: 'Effort' }} />
        <Stack.Screen name="settings-appearance" options={{ title: 'Appearance' }} />
        <Stack.Screen name="settings-notifications" options={{ title: 'Notifications' }} />
        <Stack.Screen name="settings-everything-else" options={{ title: 'Everything else' }} />
        <Stack.Screen name="settings-data-sync" options={{ title: 'Data & sync' }} />
        <Stack.Screen name="settings-review-changes" options={{ title: 'Review changes' }} />
        <Stack.Screen name="gyms" options={{ title: 'Gyms' }} />
        {/* The picker replaces this title with the part it edits. */}
        <Stack.Screen name="theme-custom" options={{ title: 'Custom colour' }} />
        <Stack.Screen name="group/mine" options={{ title: 'Manage groups' }} />
        <Stack.Screen name="group/new" options={{ title: 'New group' }} />
        <Stack.Screen name="group/join" options={{ title: 'Join group' }} />
        {/* The group screen replaces this title with the group's name once loaded. */}
        <Stack.Screen name="group/[groupId]/index" options={{ title: 'Group' }} />
        <Stack.Screen name="group/[groupId]/invite" options={{ title: 'Invite' }} />
        <Stack.Screen name="group/[groupId]/meets/index" options={{ title: 'Meets' }} />
        <Stack.Screen name="group/[groupId]/meets/[meetId]" options={{ title: 'Meet' }} />
        <Stack.Screen name="group/[groupId]/meets/schedule" options={{ title: 'Schedule meet' }} />
        <Stack.Screen name="group/[groupId]/predictions/[marketId]" options={{ title: 'Prediction' }} />
        <Stack.Screen name="group/[groupId]/predictions/history" options={{ title: 'Past weeks' }} />
        <Stack.Screen name="group/[groupId]/cows/index" options={{ title: 'CoWs' }} />
        <Stack.Screen name="group/[groupId]/cows/[cowId]" options={{ title: 'CoW standings' }} />
        <Stack.Screen name="group/[groupId]/cows/schedule" options={{ title: 'Schedule CoW' }} />
        <Stack.Screen name="group/[groupId]/members" options={{ title: 'Members' }} />
        <Stack.Screen name="group/[groupId]/exercises/index" options={{ title: 'Exercise library' }} />
        <Stack.Screen name="group/[groupId]/shared" options={{ title: 'Shared library' }} />
        <Stack.Screen name="group/[groupId]/shared/[exerciseId]" options={{ title: 'Shared exercise' }} />
        <Stack.Screen
          name="group/[groupId]/exercises/new"
          options={{ title: 'Add exercise' }}
        />
        <Stack.Screen
          name="group/[groupId]/exercises/[exerciseId]/edit"
          options={{ title: 'Exercise' }}
        />
        {/* The board replaces this title with the group exercise's name once loaded. */}
        <Stack.Screen
          name="group/[groupId]/leaderboards/[exerciseId]/index"
          options={{ title: 'Leaderboard' }}
        />
        <Stack.Screen
          name="group/[groupId]/leaderboards/[exerciseId]/history"
          options={{ title: 'History' }}
        />
        <Stack.Screen
          name="group-session/[memberId]/[sessionId]"
          options={{ title: 'Session' }}
        />
        {/* The session view and exercise page (steps 5 and 4 of the exercise/session
            redesign) draw their own top bars.
            Their titles are the back label of what they push (Gyms, Link exercise). */}
        <Stack.Screen
          name="session/[sessionId]/index"
          options={{ headerShown: false, title: 'Session' }}
        />
        <Stack.Screen
          name="session/[sessionId]/exercise/[sessionExerciseId]"
          options={{ headerShown: false, title: 'Exercise' }}
        />
        {/* The exercise picker: an iOS page sheet, closed by swiping down or its
            own Close; it draws its own header. */}
        <Stack.Screen
          name="session/[sessionId]/add-exercise"
          options={{ headerShown: false, presentation: 'modal', title: 'Select Exercise' }}
        />
        <Stack.Screen name="session/[sessionId]/compare" options={{ title: 'Session vs history' }} />
      </Stack.Protected>
      {/* Dev/test only (self-gated). Reachable while first sync is pending too: it is
          what lifts the block in tests. Not while signed out. */}
      <Stack.Protected guard={access !== 'sign-in'}>
        <Stack.Screen name="maestro-harness" options={{ headerShown: false }} />
      </Stack.Protected>
      <Stack.Protected guard={access !== 'sign-in' && isUiGalleryAllowed()}>
        <Stack.Screen name="ui-gallery" options={{ title: 'UI gallery' }} />
      </Stack.Protected>
    </Stack>
  );
}
