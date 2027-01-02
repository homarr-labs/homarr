import type { ManageTourProviderProps } from "./manage-tour";

export const ManageTourGate = async ({ enabled, ...props }: ManageTourProviderProps & { enabled: boolean }) => {
  if (!enabled) return props.children;

  const { ManageTourProvider } = await import("./manage-tour");
  return <ManageTourProvider {...props} />;
};
