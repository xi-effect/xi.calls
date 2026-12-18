/* eslint-disable @typescript-eslint/no-explicit-any */
import { TrackToggleProps, useTrackVolume } from '@livekit/components-react';
import { Track, LocalAudioTrack, LocalVideoTrack } from 'livekit-client';
import { motion } from 'framer-motion';
import {
  MicrophoneOff,
  Microphone,
  Conference,
  CameraOff,
  Screenshare,
  RedLine,
} from '@xipkg/icons';
import { useMemo, useState } from 'react';
import { cn } from '@xipkg/utils';
import {
  useCallShortcutLabel,
  useCallCommands,
  useCannotUseDevice,
  type CallCommandId,
  type DeviceMenuGroupT,
} from '@xipkg/calls-hooks';
import { openPermissionsDialog } from '@xipkg/calls-store';
import { DeviceHoverMenu } from '../DeviceHoverMenu';

interface ExtendedTrackToggleProps extends TrackToggleProps<any> {
  microTrack?: LocalAudioTrack;
  videoTrack?: LocalVideoTrack;
  screenShareTrack?: LocalVideoTrack;
  microEnabled?: boolean;
  videoEnabled?: boolean;
  screenShareEnabled?: boolean;
  showIcon?: boolean;
  className?: string;
  /** Секции попапа выбора устройств; пусто/undefined — попапа нет. */
  deviceGroups?: DeviceMenuGroupT[];
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

export const TrackToggle = ({
  microTrack,
  videoTrack,
  screenShareTrack,
  microEnabled,
  videoEnabled,
  screenShareEnabled,
  source,
  showIcon = true,
  onChange,
  className,
  deviceGroups,
  open: controlledOpen,
  onOpenChange: controlledOnOpenChange,
  ...props
}: ExtendedTrackToggleProps) => {
  // Раскрыто наружу (см. пропсы open/onOpenChange) только когда родитель явно
  // координирует несколько TrackToggle между собой; иначе — свой стейт, как раньше.
  const [internalMenuOpen, setInternalMenuOpen] = useState(false);
  const isMenuOpen = controlledOpen ?? internalMenuOpen;
  const handleMenuOpenChange = controlledOnOpenChange ?? setInternalMenuOpen;

  const isMicPermissionBlocked = useCannotUseDevice('audioinput');
  const isCameraPermissionBlocked = useCannotUseDevice('videoinput');
  const permissionBlocked =
    source === Track.Source.Microphone
      ? isMicPermissionBlocked
      : source === Track.Source.Camera
        ? isCameraPermissionBlocked
        : false;

  // Для PreJoin используем собственную логику, так как useTrackToggle работает с треками в комнате
  const track =
    source === Track.Source.Microphone
      ? microTrack
      : source === Track.Source.Camera
        ? videoTrack
        : source === Track.Source.ScreenShare
          ? screenShareTrack
          : undefined;
  const enabledFromProps =
    source === Track.Source.Microphone
      ? microEnabled
      : source === Track.Source.Camera
        ? videoEnabled
        : source === Track.Source.ScreenShare
          ? screenShareEnabled
          : false;
  // Иконка — от реального mute трека, иначе UI может показать «выкл»,
  // пока mediaStreamTrack ещё шлёт звук (рассинхрон isMicrophoneEnabled / isMuted).
  const enabled = track ? !track.isMuted : !!enabledFromProps;

  const commands = useCallCommands();
  const starting =
    source === Track.Source.Microphone
      ? commands?.microphoneStarting
      : source === Track.Source.Camera
        ? commands?.cameraStarting
        : false;

  const toggle = () => {
    if (permissionBlocked) {
      openPermissionsDialog();
      return;
    }
    // TrackToggle только сообщает намерение через onChange, а кто именно и как применяет его к треку — решает вызывающий код.
    onChange?.(!enabled, true);
  };

  const trackVol = useTrackVolume(microTrack);

  const volume = Math.round(trackVol * 100);

  // При отсутствии разрешений показываем перечёркнутый значок (как выключенный)
  const iconEnabled = enabled && !permissionBlocked;

  const icon = useMemo(() => {
    switch (source) {
      case Track.Source.Microphone:
        return iconEnabled ? (
          <Microphone className="fill-status-success-text" />
        ) : (
          <div className="relative flex items-center justify-center">
            <MicrophoneOff className="absolute" />
            <RedLine className="fill-icon-danger absolute" />
          </div>
        );
      case Track.Source.Camera:
        return iconEnabled ? (
          <Conference className="fill-status-success-text" />
        ) : (
          <div className="relative flex items-center justify-center">
            <CameraOff className="absolute" />
            <RedLine className="fill-icon-danger absolute" />
          </div>
        );
      case Track.Source.ScreenShare:
        return enabled ? (
          <Screenshare className="fill-status-success-text" />
        ) : (
          <Screenshare className="fill-icon-primary" />
        );
      default:
        return null;
    }
  }, [source, iconEnabled, enabled]);

  const handleClick = () => {
    toggle();
  };
  const shortcutActionId: CallCommandId =
    source === Track.Source.Camera
      ? 'camera.toggle'
      : source === Track.Source.ScreenShare
        ? 'screenShare.toggle'
        : 'microphone.toggle';
  const shortcut = useCallShortcutLabel(shortcutActionId);
  const showShortcut =
    source === Track.Source.Microphone ||
    source === Track.Source.Camera ||
    source === Track.Source.ScreenShare;

  const errorIndicator = permissionBlocked ? (
    <span
      className="bg-status-error-accent text-xxs-base-size absolute -top-0.5 -right-0.5 flex h-3.5 w-3.5 items-center justify-center rounded leading-none font-bold text-white"
      aria-hidden
    >
      !
    </span>
  ) : null;

  const buttonContent = (
    <>
      {showIcon && icon}
      {starting && (
        <span
          aria-hidden
          className="absolute inset-0 animate-spin rounded-full border-2 border-current border-t-transparent"
        />
      )}
      {errorIndicator}
      {props.children}
    </>
  );

  const permissionBlockedStyles = permissionBlocked
    ? 'bg-status-error-background border-2 border-border-error shadow-[inset_0_0_0_1px_rgba(255,255,255,0.6)] hover:bg-status-error-background'
    : '';

  const buttonElement =
    source === Track.Source.Microphone ? (
      <motion.button
        type="button"
        aria-busy={starting}
        onClick={handleClick}
        className={cn(
          'relative flex h-10 w-10 items-center justify-center rounded-xl transition-colors',
          !permissionBlocked && 'bg-background-surface hover:bg-background-page',
          permissionBlockedStyles,
          className,
        )}
        animate={{
          background:
            !permissionBlocked && iconEnabled
              ? `linear-gradient(to top, var(--xi-green-20) 0%, transparent ${volume}%)`
              : undefined,
        }}
        style={{
          background:
            !permissionBlocked && iconEnabled
              ? `linear-gradient(to top, var(--xi-green-20) 0%, transparent ${volume}%)`
              : undefined,
        }}
        transition={{ duration: 1 }}
        title={showShortcut && shortcut ? shortcut : undefined}
        data-umami-event="call-toggle-microphone"
        data-umami-event-state={enabled ? 'on' : 'off'}
        {...(props as unknown as any)}
      >
        {buttonContent}
      </motion.button>
    ) : (
      <button
        type="button"
        aria-busy={starting}
        onClick={handleClick}
        className={cn(
          'relative flex h-10 w-10 items-center justify-center rounded-xl transition-colors',
          !permissionBlocked && 'bg-background-surface hover:bg-background-page',
          !permissionBlocked &&
            iconEnabled &&
            'bg-status-success-background hover:bg-status-success-background',
          permissionBlockedStyles,
          className,
        )}
        title={showShortcut && shortcut ? shortcut : undefined}
        data-umami-event={
          source === Track.Source.Camera
            ? 'call-toggle-camera'
            : source === Track.Source.ScreenShare
              ? 'call-toggle-screenshare'
              : 'call-toggle-track'
        }
        data-umami-event-state={enabled ? 'on' : 'off'}
        {...props}
      >
        {buttonContent}
      </button>
    );

  return (
    <DeviceHoverMenu groups={deviceGroups} open={isMenuOpen} onOpenChange={handleMenuOpenChange}>
      {buttonElement}
    </DeviceHoverMenu>
  );
};
