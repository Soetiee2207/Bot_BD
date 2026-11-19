import { Toaster as Sonner, type ToasterProps } from 'sonner';

const Toaster = ({ ...props }: ToasterProps) => {
  return (
    <Sonner
      theme="light"
      className="toaster group"
      toastOptions={{
        classNames: {
          toast:
            'group toast bg-background text-foreground border border-border shadow-md rounded-md text-sm',
          description: 'text-muted-foreground text-xs',
        },
      }}
      {...props}
    />
  );
};

export { Toaster };
