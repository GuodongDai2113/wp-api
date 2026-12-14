import { forwardRef, type ComponentProps } from "react";
import { cn } from "../../lib/utils.js";

/** shadcn/ui 标签组件的属性。 */
export interface LabelProps extends ComponentProps<"label"> {
  /** 标签外部追加的类名。 */
  className?: string;
}

/** 渲染适用于表单控件的 shadcn/ui 标签。 */
export const Label = forwardRef<HTMLLabelElement, LabelProps>(function Label({ className, ...props }, ref) {
  return (
    <label
      ref={ref}
      className={cn("flex items-center gap-2 text-sm font-medium leading-none select-none", className)}
      {...props}
    />
  );
});
