import { useState } from 'react';
import { PeerJam } from './PeerJam';
import { BuilderTogether } from './BuilderTogether';

export function SessionBuilder({
  music,
  project,
  token,
}: {
  music?: RTCDataChannel;
  project?: RTCDataChannel;
  token?: string;
}) {
  const [choosing, choose] = useState(false);
  const [musicBusy, setMusic] = useState(false);
  const [projectBusy, setProject] = useState(false);
  const available = !musicBusy && !projectBusy;
  if (!music && !project) return null;
  return (
    <>
      {available && (
        <div className="builder-session-line">
          <button aria-expanded={choosing} onClick={() => choose(!choosing)}>
            {choosing ? 'Close Builder' : 'Build together'}
          </button>
          {choosing && (
            <small>Choose what to make. Your friend can join or decline.</small>
          )}
        </div>
      )}
      {project && (
        <BuilderTogether
          channel={project}
          token={token}
          choosing={choosing && available}
          musicBusy={musicBusy}
          onBusy={setProject}
        />
      )}
      {music && (
        <PeerJam
          channel={music}
          token={token}
          choosing={choosing && available}
          projectBusy={projectBusy}
          onBusy={setMusic}
        />
      )}
    </>
  );
}
