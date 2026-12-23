import React, { useContext } from 'react';
import { Check } from 'lucide-react';
import { ImplementationGuideContext } from './ImplementationGuideContext';
import {
  TOTAL_IMPLEMENTATION_STEPS,
  getStepConfigBySection,
  getStepNumberBySection,
} from '../../../config/implementationSteps';

interface StepHeaderCardProps {
  stepNumber?: number;
  sectionKey?: string;
  totalSteps?: number;
  stageNumber?: number;
  categoryTitle?: string;
  title: string | React.ReactNode;
  description?: string | React.ReactNode;
  completedSteps?: number; // Kept for backwards compatibility if needed
}

export const StepHeaderCard: React.FC<StepHeaderCardProps> = ({
  stepNumber: propStepNumber,
  sectionKey,
  totalSteps: propTotalSteps,
  stageNumber,
  title,
  description,
  completedSteps,
}) => {
  const {
    completedSteps: contextCompletedSteps,
    completedSections: contextCompletedSections,
    onCompleteStep,
    onCompleteSection,
  } = useContext(ImplementationGuideContext);

  const sectionConfig = sectionKey ? getStepConfigBySection(sectionKey) : undefined;
  const resolvedStepNumber = sectionKey
    ? getStepNumberBySection(sectionKey)
    : (propStepNumber ?? 1);
  const resolvedTotalSteps = propTotalSteps ?? TOTAL_IMPLEMENTATION_STEPS;

  const currentCompleted =
    contextCompletedSections.length > 0
      ? contextCompletedSections.length
      : contextCompletedSteps.length > 0
        ? contextCompletedSteps.length
        : (completedSteps ?? resolvedStepNumber);

  const isCompleted = sectionKey
    ? contextCompletedSections.includes(sectionKey) || contextCompletedSteps.includes(resolvedStepNumber)
    : contextCompletedSteps.includes(resolvedStepNumber);

  const computedStage =
    stageNumber ?? sectionConfig?.stage ?? (resolvedStepNumber <= 5 ? 1 : 2);
  const percentage = Math.min(
    100,
    Math.max(0, Math.round((currentCompleted / resolvedTotalSteps) * 100))
  );

  const handleCompleteClick = () => {
    if (sectionKey && onCompleteSection) {
      onCompleteSection(sectionKey);
    } else {
      onCompleteStep(resolvedStepNumber);
    }
  };

  return (
    <div className="bg-[#0B1120] border border-slate-800 rounded-2xl p-5 sm:p-7 shadow-xl transition-all">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-5 text-left w-full">
        {/* Información del paso */}
        <div className="space-y-2 text-left flex-1 max-w-3xl">
          <span className="text-xs sm:text-sm font-bold text-[#FF5A1F] uppercase tracking-wider block">
            {computedStage ? `ETAPA ${computedStage} · ` : ''}PASO {resolvedStepNumber} DE {resolvedTotalSteps}
          </span>
          <h2 className="text-2xl sm:text-3xl md:text-4xl font-extrabold text-white tracking-tight leading-tight">
            {title}
          </h2>
          {description && (
            <p className="text-slate-200 text-base sm:text-lg leading-relaxed font-normal pt-1 max-w-2xl sm:max-w-3xl">
              {description}
            </p>
          )}
        </div>

        {/* Tarjeta compacta de progreso */}
        <div className="bg-[#070C18]/90 border border-slate-800/80 rounded-2xl p-4 sm:p-5 w-full md:w-64 shrink-0 shadow-inner space-y-2 text-left">
          <div className="text-xs sm:text-sm font-medium text-slate-200">
            {currentCompleted} de {resolvedTotalSteps} pasos completados
          </div>

          <div className="w-full h-2 bg-slate-800/90 rounded-full overflow-hidden my-2">
            <div 
              className="h-full bg-[#FF5A1F] rounded-full transition-all duration-500 ease-out" 
              style={{ width: `${percentage}%` }}
            />
          </div>

          <div className="text-xs text-slate-400 font-medium mb-3">
            {percentage}% completado
          </div>
          
          <button 
            onClick={handleCompleteClick}
            disabled={isCompleted}
            className={`w-full py-2.5 rounded-lg text-xs font-bold uppercase tracking-wider transition-all mt-3 flex items-center justify-center gap-2 ${
              isCompleted 
                ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                : 'bg-[#FF5A1F] hover:bg-[#E04814] text-white shadow-lg shadow-[#FF5A1F]/20'
            }`}
          >
            {isCompleted ? (
              <><Check className="w-4 h-4" /> Paso Completado</>
            ) : (
              `Completar paso ${resolvedStepNumber}`
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
