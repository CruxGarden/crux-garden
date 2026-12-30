import { useEffect, useRef, useState } from 'react';
import { MobileHistory } from './MobileArchive';
import { inviteDraft, useAtlasInvitation } from './AtlasInvitation';
import type { Creation } from './SaveProject';
import type { Jam } from './jam';
import type { SharedProject } from './sharedProject';
import { PeerJam } from './PeerJam';
import { BuilderTogether } from './BuilderTogether';

declare const __MOBILE_VISIT__: boolean;

export function SessionBuilder({
  music,
  project,
  token,
  block,
  inviteId,
  recipient,
  recover,
}: {
  block: () => void;
  music?: RTCDataChannel;
  project?: RTCDataChannel;
  token?: string;
  recipient: string;
  recover: (draft: Creation) => void;
  inviteId?: string;
}) {
  const [choosing, choose] = useState(false);
  const [musicBusy, setMusic] = useState(false);
  const [projectBusy, setProject] = useState(false);
  const available = !musicBusy && !projectBusy;
  const editor = useRef<SharedProject | null>(null);
  const jam = useRef<Jam | null>(null);
  const atlas = useAtlasInvitation(
    token,
    inviteId,
    recipient,
    editor,
    jam,
    available,
  );
  const [, refresh] = useState(0);
  useEffect(() => {
    const changed = () => {
      atlas.discard();
      refresh((n) => n + 1);
    };
    music?.addEventListener('close', changed);
    project?.addEventListener('close', changed);
    return () => {
      atlas.discard();
      music?.removeEventListener('close', changed);
      project?.removeEventListener('close', changed);
    };
  }, [music, project, atlas.discard]);
  if (
    (!music || music.readyState === 'closed') &&
    (!project || project.readyState === 'closed')
  )
    return null;
  return (
    <>
      {atlas.preview}
      {available && !atlas.reviewing && (
        <div className="builder-session-line">
          <button aria-expanded={choosing} onClick={() => choose(!choosing)}>
            {choosing ? 'Close Builder' : 'Build together'}
          </button>
          {choosing && (
            <small>
              Edits are shared live. Keep passwords, sign-in codes and payment
              details private.
            </small>
          )}
        </div>
      )}
      {typeof __MOBILE_VISIT__ !== 'undefined' && __MOBILE_VISIT__ &&
        choosing && available && (
          <MobileHistory
            share={{
              recipient,
              invite: (draft) => inviteDraft(draft, editor.current, jam.current),
            }}
          />
        )}
      {project && (
        <BuilderTogether
          channel={project}
          current={editor}
          original={!atlas.music ? atlas.target : undefined}
          recover={recover}
          ended={atlas.projectEnded}
          token={token}
          choosing={choosing && available && !atlas.reviewing}
          musicBusy={musicBusy}
          block={block}
          onBusy={setProject}
        />
      )}
      {music && (
        <PeerJam
          channel={music}
          session={jam}
          original={atlas.music ? atlas.target : undefined}
          recover={recover}
          ended={atlas.musicEnded}
          token={token}
          choosing={choosing && available && !atlas.reviewing}
          projectBusy={projectBusy}
          block={block}
          onBusy={setMusic}
        />
      )}
    </>
  );
}
