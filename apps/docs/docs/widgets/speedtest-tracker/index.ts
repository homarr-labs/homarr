import { WidgetDefinition } from "@site/src/types";
import { IconSpeedboat } from "@tabler/icons-react";

export const speedtestTrackerWidget: WidgetDefinition = {
  icon: IconSpeedboat,
  name: "Speedtest Tracker",
  description: "Displays speed test results from your Speedtest Tracker instance.",
  path: "../../widgets/speedtest-tracker",
  configuration: {
    items: [
      {
        name: "Show latest result",
        description: "Displays download speed, upload speed, and ping from the latest completed test.",
        values: { type: "boolean" },
        defaultValue: "yes",
      },
      {
        name: "Show averages",
        description: "Displays average download speed, upload speed, and ping across all recorded tests.",
        values: { type: "boolean" },
        defaultValue: "yes",
      },
      {
        name: "Show recent results",
        description:
          "Charts download and upload speeds for the last 24 hours. If fewer than two tests completed in that time, the chart uses the latest 12 completed tests instead. At least two completed tests are required.",
        values: { type: "boolean" },
        defaultValue: "yes",
      },
      {
        name: "Show ping graph",
        description: "Adds a ping chart for the same tests when space allows. Requires 'Show recent results'.",
        values: { type: "boolean" },
        defaultValue: "yes",
      },
    ],
  },
};
