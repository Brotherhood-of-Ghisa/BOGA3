import { useState } from 'react';
import { View } from 'react-native';

import { ActionButton, FormError, FormField, Sheet, makeStyles, uiSpace } from '@/components/ui';
import { describeGroupWriteError, GroupApiError, useGroupAction, useMountedRef } from '@/src/groups';
import { addTechniqueVideo } from '@/src/groups/api';
import { parseTechniqueVideo, readTechniqueVideoLink, readTechniqueVideoTime, readTechniqueVideoTitle } from '@/src/groups/technique-video-source';
import type { TechniqueVideoSource, TechniqueVideoTarget } from '@/src/groups/technique-video-wire';

export function AddTechniqueVideoSheet({ target, offline, onClose, onSaved }: {
  target: TechniqueVideoTarget;
  offline: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const styles = useStyles();
  const [visible, setVisible] = useState(true);
  const [link, setLink] = useState('');
  const [start, setStart] = useState<string | null>(null);
  const [end, setEnd] = useState('');
  const [validation, setValidation] = useState<string | null>(null);
  const mounted = useMountedRef();
  const copiedStart = readTechniqueVideoLink(link)?.copiedStart;
  const copiedSeconds = copiedStart ? readTechniqueVideoTime(copiedStart) : null;
  const shownStart = start ?? (copiedSeconds === null ? '' : String(copiedSeconds));
  const writer = useGroupAction(async (source: TechniqueVideoSource) => {
    const title = await readTechniqueVideoTitle(source.videoId);
    if (!mounted.current) throw new GroupApiError('INTERNAL', 'The add video form was closed.');
    return addTechniqueVideo(target, source, title);
  });
  const disabled = offline || writer.pending;

  const submit = async () => {
    const parsed = parseTechniqueVideo(link, shownStart, end);
    if ('error' in parsed) {
      setValidation(parsed.error);
      return;
    }
    setValidation(null);
    const result = await writer.run(parsed.source);
    if (result.ok) {
      onSaved();
      setVisible(false);
    }
  };

  const error = validation ?? (writer.error && describeGroupWriteError(writer.error));
  return (
    <Sheet dismissLabel="Dismiss add video" keyboardAvoiding onDismiss={() => {
      if (!writer.pending) setVisible(false);
    }} onDismissed={onClose} testID="add-technique-video-sheet" title="Add video" visible={visible}>
      <View style={styles.fields}>
        <FormField accessibilityLabel="YouTube link" autoCapitalize="none" autoCorrect={false} editable={!disabled}
          face="text" keyboardType="url" label="YouTube link" onChangeText={setLink} testID="technique-video-link" value={link} />
        <FormField accessibilityLabel="Start time" editable={!disabled} label="Start time" onChangeText={setStart}
          placeholder="0:00" testID="technique-video-start" value={shownStart} />
        <FormField accessibilityLabel="End time, optional" editable={!disabled} label="End time (optional)" onChangeText={setEnd}
          placeholder="0:00" testID="technique-video-end" value={end} />
        <FormError message={offline ? 'Connect to the internet to add this video.' : error} />
        <ActionButton disabled={disabled} label={writer.pending ? 'Saving…' : 'Add video'}
          onPress={() => void submit()} testID="technique-video-add-save" variant="primary" />
      </View>
    </Sheet>
  );
}

const useStyles = makeStyles(() => ({
  fields: { padding: uiSpace.md, gap: uiSpace.sm },
}));
