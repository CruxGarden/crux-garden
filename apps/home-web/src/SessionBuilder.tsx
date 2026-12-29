import { useEffect, useState } from 'react';
import { PeerJam } from './PeerJam';
import { BuilderTogether } from './BuilderTogether';

export function SessionBuilder({
  music,
  project,
  token,
  block,
}: {
  block: () => void;
  music?: RTCDataChannel;
  project?: RTCDataChannel;
  token?: string;
}) {
  const [choosing, choose] = useState(false);
  const [musicBusy, setMusic] = useState(false);
  const [projectBusy, setProject] = useState(false);
  const available = !musicBusy && !projectBusy;
  const [, refresh] = useState(0);
  useEffect(() => {
    const changed = () => refresh((n) => n + 1);
    music?.addEventListener('close', changed);
    project?.addEventListener('close', changed);
    return () => {
      music?.removeEventListener('close', changed);
      project?.removeEventListener('close', changed);
    };
  }, [music, project]);
  if (
    (!music || music.readyState === 'closed') &&
    (!project || project.readyState === 'closed')
  )
    return null;
  return (
    <>
      {available && (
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
      {project && (
        <BuilderTogether
          channel={project}
          token={token}
          choosing={choosing && available}
          musicBusy={musicBusy}
          block={block}
          onBusy={setProject}
        />
      )}
      {music && (
        <PeerJam
          channel={music}
          token={token}
          choosing={choosing && available}
          projectBusy={projectBusy}
          block={block}
          onBusy={setMusic}
        />
      )}
    </>
  );
}
