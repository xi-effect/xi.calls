import { useTranslation } from 'react-i18next';
import { usePersistentUserChoices } from '@xipkg/calls-hooks';

type Props = {
  kind: 'camera' | 'microphone';
  input: {
    usedDefault?: boolean;
    failure: 'missing' | 'busy' | 'access' | 'failed' | undefined;
    retry: () => void;
  };
};

export function PreviewInputError({ kind, input }: Props) {
  const { t } = useTranslation('calls');
  const { userChoices, saveAudioInputDeviceId, saveVideoInputDeviceId } =
    usePersistentUserChoices();
  const camera = kind === 'camera';
  if (!input.failure) {
    return input.usedDefault ? (
      <span role="status" className="text-s-base">
        {camera ? t('preJoin.camera') : t('preJoin.capture.microphone')} —{' '}
        {t('preJoin.capture.fallback')}
      </span>
    ) : null;
  }
  const id = camera ? userChoices.videoDeviceId : userChoices.audioDeviceId;
  const select = camera ? saveVideoInputDeviceId : saveAudioInputDeviceId;
  return (
    <div role="status" className="text-s-base flex flex-wrap items-center gap-2">
      <span>
        {camera ? t('preJoin.camera') : t('preJoin.capture.microphone')} —{' '}
        {t(`preJoin.capture.${input.failure}`)}
      </span>
      <button type="button" className="text-text-link underline" onClick={input.retry}>
        {t('preJoin.capture.retry')}
      </button>
      {id && id !== 'default' && input.failure !== 'access' && (
        <button
          type="button"
          className="text-text-link underline"
          onClick={() => select('default')}
        >
          {t('preJoin.capture.useDefault')}
        </button>
      )}
    </div>
  );
}
