import type { ComponentType, SVGProps } from 'react';
import {
  Crosshair,
  ChevronDown,
  ChevronUp,
  Search,
  Equal,
  PlusCircle,
  MinusCircle,
  RotateCcw,
  X,
  Settings,
  AlertTriangle,
  Waves,
  BarChart2,
} from 'lucide-react';

type IconProps = Omit<SVGProps<SVGSVGElement>, 'color'> & {
  size?: number;
  title?: string;
};

function uiGlyph(Glyph: ComponentType<any>, name: string) {
  function UiGlyph({ size = 20, title, className, ...props }: IconProps) {
    const labelled = Boolean(title || props['aria-label']);
    return (
      <Glyph
        {...props}
        className={['ui-icon', className].filter(Boolean).join(' ')}
        size={size}
        strokeWidth={size < 16 ? 2.25 : 1.85}
        focusable="false"
        role={labelled ? 'img' : undefined}
        aria-hidden={labelled ? undefined : true}
        aria-label={title || props['aria-label']}
      />
    );
  }
  UiGlyph.displayName = name;
  return UiGlyph;
}

export const GammaIcon = uiGlyph(Crosshair, 'GammaIcon');
export const ChevronDownIcon = uiGlyph(ChevronDown, 'ChevronDownIcon');
export const ChevronUpIcon = uiGlyph(ChevronUp, 'ChevronUpIcon');
export const SearchIcon = uiGlyph(Search, 'SearchIcon');
export const DragHandleIcon = uiGlyph(Equal, 'DragHandleIcon');
export const AddCircleIcon = uiGlyph(PlusCircle, 'AddCircleIcon');
export const RemoveCircleIcon = uiGlyph(MinusCircle, 'RemoveCircleIcon');
export const ResetIcon = uiGlyph(RotateCcw, 'ResetIcon');
export const CloseIcon = uiGlyph(X, 'CloseIcon');
export const GearIcon = uiGlyph(Settings, 'GearIcon');
export const AlertTriangleIcon = uiGlyph(AlertTriangle, 'AlertTriangleIcon');
export const WavesIcon = uiGlyph(Waves, 'WavesIcon');
export const ChartBarIcon = uiGlyph(BarChart2, 'ChartBarIcon');
