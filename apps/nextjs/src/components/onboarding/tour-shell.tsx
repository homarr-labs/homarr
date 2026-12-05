"use client";

import type { PropsWithChildren, ReactNode } from "react";
import { useEffect, useEffectEvent, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Center, Image, Tour, useMatches } from "@mantine/core";
import type { FloatingPosition, MantineBreakpoint } from "@mantine/core";
import { useHotkeys } from "@mantine/hooks";

import { useSettings } from "@homarr/settings";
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
const targetSelector = (id: string) => `[data-tour-target="${id}"]`;

const waitForTourTarget = (selector: string, onSettled: () => void) => {
  let stopped = false;
  const stop = () => {
    stopped = true;
    observer.disconnect();
    clearTimeout(timeout);
  };
  const settle = () => {
    if (stopped) return;
    stop();
    onSettled();
  };
  const observer = new MutationObserver(() => {
    if (document.querySelector(selector)) settle();
  });
  const timeout = setTimeout(settle, targetTimeoutMs);
  observer.observe(document.body, { childList: true, subtree: true });
  if (document.querySelector(selector)) settle();
  return stop;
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

    const route = stepRoutes?.[nextStep.id];
    if (!route || route === currentRoute) {
      setPendingStep(null);
      setStep(index);
      return;
    }

    router.push(route);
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

    return waitForTourTarget(targetSelector(nextStep.id), () => {
      setStep(pendingStep.index);
      setPendingStep(null);
    });
  }, [currentRoute, pendingStep, started, steps]);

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

  const active = started && pendingStep === null;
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
            target={targetSelector(tourStep.id)}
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
