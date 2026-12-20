declare module "@canvasjs/react-charts" {
  import type { ComponentType } from "react";

  interface CanvasJSChartProps {
    options: unknown;
    containerProps?: Record<string, unknown>;
  }

  const CanvasJSReact: {
    CanvasJSChart: ComponentType<CanvasJSChartProps>;
  };

  export default CanvasJSReact;
}
