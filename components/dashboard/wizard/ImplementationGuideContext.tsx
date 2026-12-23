import { createContext } from 'react';

export const ImplementationGuideContext = createContext<{
  completedSteps: number[];
  completedSections: string[];
  onCompleteStep: (step: number) => void;
  onCompleteSection?: (sectionKey: string) => void;
}>({
  completedSteps: [],
  completedSections: [],
  onCompleteStep: () => {},
  onCompleteSection: undefined,
});
