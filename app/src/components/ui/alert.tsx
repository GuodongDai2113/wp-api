import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "../../lib/utils.js";

/** shadcn/ui 通知提示的变体样式。 */
const alertVariants = cva(
  "relative grid w-full grid-cols-[0_1fr] items-start gap-y-0.5 rounded-lg border px-4 py-3 text-sm has-[>svg]:grid-cols-[calc(var(--spacing)*4)_1fr] has-[>svg]:gap-x-3 [&>svg]:size-4 [&>svg]:translate-y-0.5",
  {
    variants: {
      /** 通知提示的语义外观。 */
      variant: {
        default: "bg-card text-card-foreground",
        destructive: "border-destructive/30 bg-card text-destructive [&>svg]:text-current",
        success: "border-emerald-300 bg-card text-emerald-700 [&>svg]:text-current",
      },
    },
    defaultVariants: { variant: "default" },
  },
);

/** shadcn/ui 通知提示组件的属性。 */
export interface AlertProps extends ComponentProps<"div">, VariantProps<typeof alertVariants> {
  /** 通知外部追加的类名。 */
  className?: string;
}

/** 渲染 shadcn/ui 通知提示。 */
export function Alert({ className, variant, ...props }: AlertProps) {
  return <div role="alert" className={cn(alertVariants({ variant }), className)} {...props} />;
}

/** 渲染通知提示的说明正文。 */
export function AlertDescription({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn("col-start-2 grid justify-items-start gap-1 text-sm [&_p]:leading-relaxed", className)}
      {...props}
    />
  );
}
