// Real replies from a ReCasaOS box, adjusted to the final contract.
export const fullSummary = {
  schema: 1,
  version: "0.4.95",
  update: {
    available: true,
    latest: "0.5.282",
  },
  uptime_seconds: 15822,
  reboot_required: false,
  load: {
    "1": 2.04,
    "5": 4.71,
    "15": 4.57,
  },
  cpu: {
    model: "AMD Ryzen 9 5900X 12-Core Processor",
    percent: 0.3,
    cores: [1.1, 0, 0.2, 0, 0.7, 0.2, 0.7, 0, 0, 0.2, 0.2, 0, 0.5, 0, 0.9, 0.2, 0.2, 0, 0.7, 0.2, 0.2, 0.2, 0, 0.5],
    temperature: null,
  },
  memory: {
    total: 67378257920,
    used: 2427498496,
    available: 64323436544,
  },
  network: {
    up: 0,
    down: 0,
  },
  gpu: [],
  volumes: [
    {
      name: "System",
      mount_point: "/",
      disk: "vda",
      size: 10737418240,
      used: 1073741824,
      available: 9663676416,
    },
  ],
  disks: [
    {
      name: "vda",
      model: "System",
      temperature: null,
      smart: "unavailable",
      healthy: true,
    },
    {
      name: "vdb",
      model: null,
      temperature: null,
      smart: "unavailable",
      healthy: true,
    },
  ],
  errors: [],
};
