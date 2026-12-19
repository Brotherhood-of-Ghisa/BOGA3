import { useDateFormat } from '@/src/preferences/hooks';
import { formatLocalDateTime } from '@/src/utils/local-time';
import { comparePreview } from '@/src/auth/preview-comparison';
import { previewBuild } from '@/src/config/preview';
import { isAtlasTest, recoveryEnabled } from '@/src/config/atlas';
import { Stack } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ActionButton, Card, FormField, Notice, makeStyles, PageHeader, uiSpace } from '@/components/ui';
import { useAuth } from '@/src/auth';
import { clearAuthRequired } from '@/src/sync/auth-required-signal';

const EMPTY_FORM_ERROR = 'Enter your email and password to continue.';
const INVALID_EMAIL_ERROR = 'Enter a valid email address.';
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Dedicated sign-in entry point: while auth is configured and the user must sign
 * in, it is the only route the root stack declares, so no data screen renders. It
 * reuses the
 * signed-out credential pattern from the Profile screen (email + password +
 * inline error), so the launch gate introduces no new interaction pattern.
 *
 * On a successful sign-in the shared auth snapshot flips to a live session; the
 * root stack then removes this route and the router moves on to the first-sync
 * block or the app, so this screen needs no explicit navigation on success.
 *
 * When auth is unconfigured there is no working credential path, so the screen
 * shows the disabled-reason message instead of a form that cannot succeed. The
 * app routes stay open in that local-only state; this screen still documents the
 * missing credential path when opened directly.
 */
export default function SignInScreen() {
  const styles = useStyles();
  const { clearAuthError, disabledReason, isConfigured, lastError, signInWithPassword, status } = useAuth();

  const atlas = isAtlasTest();
  const preview = previewBuild();
  const passwordLabel = preview ? 'Atlas Preview password' : 'Password';
  const [email, setEmail] = useState(atlas && !preview ? 'atlas-owner@example.com' : '');
  const [password, setPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [summary, setSummary] = useState<Comparison | null>(null);
  const isAuthRestoring = status === 'restoring';
  const isBusy = isSubmitting || isAuthRestoring;
  const inlineError = formError ?? lastError ?? null;
  const authDisabledMessage = !isConfigured ? disabledReason ?? 'Supabase mobile auth is not configured.' : null;

  const resetInlineError = () => {
    setSummary(null);
    setFormError(null);
    clearAuthError();
  };

  const handleEmailChange = (value: string) => {
    setEmail(value);
    resetInlineError();
  };

  const handlePasswordChange = (value: string) => {
    setPassword(value);
    resetInlineError();
  };

  const handleSignIn = async (compare = false) => {
    if (isBusy) {
      return;
    }

    const trimmedEmail = email.trim();

    if (!trimmedEmail || !password) {
      setFormError(EMPTY_FORM_ERROR);
      return;
    }

    if (!EMAIL_PATTERN.test(trimmedEmail)) {
      setFormError(INVALID_EMAIL_ERROR);
      return;
    }

    resetInlineError();
    setIsSubmitting(true);

    try {
      if (compare && preview) {
        const result = await comparePreview(trimmedEmail, password);
        setPassword('');
        setSummary(result);
        return;
      }
      await signInWithPassword({ email: trimmedEmail, password });
      // A live session now exists; lower any stale "no signed-in user" flag a
      // prior cycle raised so the root stack leaves sign-in immediately.
      clearAuthRequired();
      setEmail(trimmedEmail);
    } catch (error) {
      setFormError(compare ? 'Comparison unavailable. Check your Preview credentials and try again.'
        : error instanceof Error ? error.message : 'Unable to sign in right now.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea} testID="sign-in-screen">
      <Stack.Screen options={{ headerShown: false }} />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.flex}>
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          style={styles.flex}>
          <SignInHeading preview={preview} atlas={atlas} />

          {authDisabledMessage ? (
            <Notice
              icon="warning"
              message={authDisabledMessage}
              testID="sign-in-auth-disabled-card"
              title="Sign-in unavailable"
            />
          ) : (
            <Card style={styles.card} testID="sign-in-card">
              <FormField
                accessibilityLabel="Email"
                editable={!isBusy}
                autoCapitalize="none"
                autoCorrect={false}
                face="text"
                keyboardType="email-address"
                label="Email"
                onChangeText={handleEmailChange}
                placeholder="you@example.com"
                testID="sign-in-email-input"
                textContentType={preview ? 'none' : 'emailAddress'}
                value={email}
              />

              <FormField
                accessibilityLabel={passwordLabel}
                editable={!isBusy}
                autoCapitalize="none"
                autoCorrect={false}
                face="text"
                label={passwordLabel}
                onChangeText={handlePasswordChange}
                placeholder={preview ? "Separate test password" : "Enter password"}
                secureTextEntry
                testID="sign-in-password-input"
                autoComplete={preview ? 'off' : undefined}
                textContentType={atlas ? 'none' : 'password'}
                value={password}
              />

              {inlineError ? <Notice live message={inlineError} testID="sign-in-inline-error" tone="danger" /> : null}

              <SignInActions busy={!isConfigured || isBusy} preview={preview} summary={summary}
                submitting={isSubmitting} submit={handleSignIn} />
            </Card>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}


type Comparison = Awaited<ReturnType<typeof comparePreview>>;

function PreviewSummary({ result }: { result: Comparison }) {
  const dateFormat = useDateFormat();
  const message = 'Snapshot ' + formatLocalDateTime(result.snapshot.getTime(), dateFormat)
    + '\nCopied session rows · ' + result.completed
    + (result.latest ? '\nLatest record · ' + formatLocalDateTime(result.latest.getTime(), dateFormat) : '');
  return <Notice live title="Read-only comparison" message={message} testID="preview-summary" />;
}

function SignInHeading({ preview, atlas }: { preview: boolean; atlas: boolean }) {
  if (preview) return <>
    <PageHeader title="Boga3 Preview" />
    <Notice
      message="Preview · Test workouts may be erased."
      testID="preview-sign-in-notice"
    />
  </>;
  if (!atlas) return <PageHeader title="Sign in" />;
  return <>
    <PageHeader title="Atlas test" />
    <Notice
      message={recoveryEnabled()
        ? 'Atlas and Frankfurt use HTTPS. Enter only the Atlas test password here.'
        : 'Use only the Atlas test password. This private HTTP connection is unencrypted.'}
      testID="atlas-sign-in-notice"
    />
  </>;
}

function SignInActions({ busy, preview, summary, submitting, submit }: {
  busy: boolean; preview: boolean; summary: Comparison | null; submitting: boolean; submit: (compare?: boolean) => Promise<void>;
}) {
  return <>
    {summary ? <PreviewSummary result={summary} /> : null}
    {preview ? (
      <ActionButton
        label="Compare history"
        variant="outline"
        disabled={busy}
        testID="preview-compare"
        onPress={() => { void submit(true); }}
      />
    ) : null}
    <ActionButton
      accessibilityLabel={preview ? 'Sign in to test workouts' : 'Sign in'}
      disabled={busy}
      label={preview ? 'Sign in to test workouts' : submitting ? 'Signing in…' : 'Sign in'}
      onPress={() => {
        void submit();
      }}
      testID="sign-in-submit-button"
      variant="primary"
    />
  </>;
}

const useStyles = makeStyles((roles) => ({
  safeArea: {
    flex: 1,
    backgroundColor: roles.paper,
  },
  flex: {
    flex: 1,
  },
  // Centred on the page, so the form sits where the thumb is.
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: uiSpace.lg,
    gap: uiSpace.lg,
  },
  card: {
    padding: uiSpace.lg,
    gap: uiSpace.md,
  },
}));
