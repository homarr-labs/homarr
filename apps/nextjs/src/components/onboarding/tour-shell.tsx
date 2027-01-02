"use client";

import type { PropsWithChildren, ReactNode } from "react";
import { useEffect, useEffectEvent, useMemo, useState, useSyncExternalStore } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Center, Image, Tour, useMatches } from "@mantine/core";
import type { FloatingPosition, MantineBreakpoint } from "@mantine/core";
import { useHotkeys, useIsomorphicEffect } from "@mantine/hooks";

import { useSettings } from "@homarr/settings";
import { spotlightStore } from "@homarr/spotlight/store";
import { useCurrentLocale, useI18n } from "@homarr/translation/client";

export interface TourShellStep {
  id: string;
  title: string;
  content: ReactNode;
  position?: FloatingPosition;
  withScrollIntoView?: boolean;
}

interface TourShellProps extends PropsWithChildren {
  steps: TourShellStep[];
  started: boolean;
  onEnd: () => void;
  stepRoutes?: Record<string, string>;
  position?: Partial<Record<MantineBreakpoint, FloatingPosition>>;
}

const targetTimeoutMs = 5000;
const navigationTimeoutMs = 15000;

const findVisibleTarget = (id: string) =>
  [...document.querySelectorAll<HTMLElement>(`[data-tour-target="${id}"]`)].find(
    (element) => element.getClientRects().length > 0,
  ) ?? null;

const waitForTourTarget = (id: string, onSettled: (target: HTMLElement | null) => void) => {
  let stopped = false;
  const stop = () => {
    stopped = true;
    observer.disconnect();
    clearTimeout(timeout);
  };
  const settle = () => {
    if (stopped) return;
    stop();
    onSettled(findVisibleTarget(id));
  };
  const settleWhenVisible = () => {
    if (findVisibleTarget(id)) settle();
  };
  const observer = new MutationObserver(settleWhenVisible);
  const timeout = setTimeout(settle, targetTimeoutMs);
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["data-tour-target"],
  });
  settleWhenVisible();
  return stop;
};

const isVisibleTarget = (element: HTMLElement | null, id: string): element is HTMLElement =>
  element !== null && element.isConnected && element.dataset.tourTarget === id && element.getClientRects().length > 0;

const useVisibleTourTarget = (id: string | undefined, enabled: boolean) => {
  const [target, setTarget] = useState<HTMLElement | null>(null);

  useIsomorphicEffect(() => {
    if (!enabled || !id) {
      setTarget(null);
      return;
    }
    const refresh = () => setTarget((current) => (isVisibleTarget(current, id) ? current : findVisibleTarget(id)));
    refresh();
    const observer = new MutationObserver(refresh);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-tour-target"],
    });
    window.addEventListener("resize", refresh);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", refresh);
    };
  }, [enabled, id]);

  return useMemo(() => ({ current: target }), [target]);
};

export const TourShell = ({ steps, started, onEnd, stepRoutes, position, children }: TourShellProps) => {
  const tCommon = useI18n("common.action");
  const tTour = useI18n("onboardingTour");
  const { branding } = useSettings();
  const router = useRouter();
  const pathname = usePathname();
  const locale = useCurrentLocale();
  const defaultPosition = useMatches<FloatingPosition>(position ?? { base: "bottom", md: "right" });
  let currentRoute = pathname;
  const localePrefix = `/${locale}/`;
  if (currentRoute.startsWith(localePrefix)) {
    currentRoute = currentRoute.slice(localePrefix.length - 1);
  }
  currentRoute = currentRoute.replace(/\/$/, "");

  const [step, setStep] = useState(0);
  const [pendingStep, setPendingStep] = useState<{ index: number; route: string } | null>(null);

  const goToStep = (index: number) => {
    const nextStep = steps[index];
    if (!nextStep) return;

    const route = stepRoutes?.[nextStep.id] ?? currentRoute;
    if (route === currentRoute) {
      if (findVisibleTarget(nextStep.id)) {
        setStep(index);
        setPendingStep(null);
        return;
      }
    } else {
      router.push(route);
    }
    setPendingStep({ index, route });
  };

  useEffect(() => {
    if (!started || !pendingStep) return;
    const nextStep = steps[pendingStep.index];
    if (!nextStep) return;

    if (pendingStep.route !== currentRoute) {
      const timeout = setTimeout(() => setPendingStep(null), navigationTimeoutMs);
      return () => clearTimeout(timeout);
    }

    return waitForTourTarget(nextStep.id, () => {
      setStep(pendingStep.index);
      setPendingStep(null);
    });
  }, [currentRoute, pendingStep, started, steps]);

  const followRouteChange = useEffectEvent(() => {
    if (!started || pendingStep || !stepRoutes) return;
    const currentStep = steps[step];
    if (!currentStep || stepRoutes[currentStep.id] === currentRoute) return;
    const routeStepIndex = steps.findIndex((tourStep) => stepRoutes[tourStep.id] === currentRoute);
    if (routeStepIndex !== -1) goToStep(routeStepIndex);
  });

  useEffect(() => followRouteChange(), [currentRoute, pendingStep]);

  const handleEnd = () => {
    setPendingStep(null);
    onEnd();
  };

  const goForward = () => {
    if (step >= steps.length - 1) handleEnd();
    else goToStep(step + 1);
  };

  const resumeAtCurrentStep = useEffectEvent(() => goToStep(Math.min(pendingStep?.index ?? step, steps.length - 1)));

  useEffect(() => {
    if (started) resumeAtCurrentStep();
  }, [started]);

  // Only the topmost dialog should trap focus and handle Escape.
  const spotlightOpened = useSyncExternalStore(
    spotlightStore.subscribe,
    () => spotlightStore.getState().opened,
    () => false,
  );
  const active = started && pendingStep === null && !spotlightOpened;
  const activeTarget = useVisibleTourTarget(steps[step]?.id, active);
  useHotkeys(active ? [["Enter", goForward]] : [], ["INPUT", "TEXTAREA", "SELECT", "BUTTON", "A"]);

  return (
    <>
      {children}
      <Tour
        active={active}
        step={step}
        onStepChange={goToStep}
        onClose={handleEnd}
        maxWidth={420}
        spotlightPadding={12}
        spotlightRadius={12}
        tooltipShadow="xl"
        withScrollIntoView={steps[step]?.withScrollIntoView ?? true}
        vars={() => ({ root: { "--tour-tooltip-radius": "var(--mantine-radius-lg)" } })}
        labels={{
          skip: tTour("skip"),
          back: tTour("prev"),
          next: tCommon("next"),
          close: tTour("done"),
          stepCounter: (current, total) => `${current} / ${total}`,
        }}
      >
        {steps.map((tourStep, index) => (
          <Tour.Step
            key={tourStep.id}
            target={index === step ? activeTarget : undefined}
            title={tourStep.title}
            position={tourStep.position ?? defaultPosition}
          >
            {index === 0 && (
              <Center pb="sm">
                <Image
                  src={branding.logoImageUrl ?? "/logo/logo.png"}
                  alt={`${branding.appName} logo`}
                  w={64}
                  h={64}
                  fit="contain"
                />
              </Center>
            )}
            {tourStep.content}
          </Tour.Step>
        ))}
      </Tour>
    </>
  );
};
