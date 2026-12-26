import React, { useSyncExternalStore } from 'react';
import { Music, RefreshCw, Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useStudioStore } from '../../core/useStudioStore';
import { useProjectConfig } from '../../core/useProjectConfig';
import { SidebarSection } from '../../components/lookup/CollapsibleSidebar';
import { DockSectionStack } from '../../components/layout/DockSectionStack';
import { ProjectReferenceLibrary } from '../../core/projects/ProjectReferenceLibrary';
import { ThemedAlert } from '../../components/ui/themed/ThemedAlert';
import AiSongRecreator from './AiSongRecreator';
import {
  getAudioAiToolsSession,
  subscribeAudioAiToolsSession,
} from './audioAiToolsSession';

export const AudioControls: React.FC = () => {
  const { activateProject, flushPersistence } = useStudioStore();

  return (
    <div className="h-full min-h-0 overflow-y-auto custom-scrollbar bg-studio-panel">
      <ProjectReferenceLibrary
        onProjectChange={activateProject}
        onBeforeExport={flushPersistence}
      />
    </div>
  );
};

export const AudioAiTools: React.FC = () => {
  const { t } = useTranslation('audioMixer');
  const audioSession = useSyncExternalStore(
    subscribeAudioAiToolsSession,
    getAudioAiToolsSession,
    getAudioAiToolsSession,
  );
  const {
    autoSyncAudio,
    sceneMetadata,
    isAnalyzingScene,
    sceneAnalysisError,
    sceneAnalysisRevision,
    updateConfig,
    analyzeScene,
  } = useProjectConfig();

  return (
    <div className="h-full min-h-0 overflow-y-auto custom-scrollbar bg-studio-panel">
      <DockSectionStack storageKey="studio-audio-sections:v1">
        <SidebarSection
          title={t('editor.midiTools')}
          icon={Music}
        >
          {audioSession ? (
            <AiSongRecreator {...audioSession} />
          ) : (
            <p role="status" className="text-[9px] text-studio-text-dim">
              {t('editor.midiToolsUnavailable')}
            </p>
          )}
        </SidebarSection>
        <SidebarSection
          title={t('editor.sceneAnalysis')}
          icon={Sparkles}
          attentionKey={sceneAnalysisRevision > 0 ? sceneAnalysisRevision : undefined}
        >
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <label className="text-[10px] font-bold text-studio-text-dim uppercase tracking-wider">
                {t('editor.syncSceneContext')}
              </label>
              <button
                onClick={() => updateConfig('autoSyncAudio', !autoSyncAudio)}
                aria-pressed={autoSyncAudio}
                className={`px-2 py-0.5 rounded text-[9px] font-bold border transition-all ${autoSyncAudio ? 'bg-studio-accent border-studio-accent text-white' : 'bg-studio-panel-darker border-studio-border text-studio-text-dim'}`}
              >
                {autoSyncAudio ? t('editor.syncOn') : t('editor.syncOff')}
              </button>
            </div>

            <div className="flex flex-col gap-3 rounded border border-studio-border/30 bg-studio-panel-darker p-3">
              <button
                onClick={analyzeScene}
                disabled={isAnalyzingScene}
                title={t('editor.extractSceneContext')}
                className={`w-full py-1.5 rounded text-[10px] font-bold flex items-center justify-center gap-2 border transition-all ${isAnalyzingScene ? 'bg-purple-900/20 border-purple-900/50 text-purple-400' : 'bg-purple-900/10 border-purple-900/30 text-purple-400 hover:bg-purple-900/20'}`}
              >
                {isAnalyzingScene ? <RefreshCw size={12} className="animate-spin" /> : <Sparkles size={12} />}
                <span>{isAnalyzingScene ? t('editor.analyzing') : t('editor.extractSceneContext')}</span>
              </button>
              {sceneAnalysisError && (
                <ThemedAlert variant="destructive" className="p-2 text-xs">{sceneAnalysisError}</ThemedAlert>
              )}

              {sceneMetadata && sceneMetadata.mood && (
                <div className="flex flex-col gap-1.5 animate-in fade-in slide-in-from-top-1 duration-500">
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="text-studio-text-dim uppercase tracking-tighter">Detected Mood</span>
                    <span className="text-studio-accent font-bold uppercase">{sceneMetadata.mood}</span>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {sceneMetadata.keywords?.map((kw: string) => (
                      <span key={kw} className="px-1.5 py-0.5 bg-white/5 rounded text-[8px] text-studio-text-dim border border-white/5 uppercase font-mono">{kw}</span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </SidebarSection>
      </DockSectionStack>
    </div>
  );
};
