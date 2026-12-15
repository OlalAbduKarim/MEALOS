
import React, { useState } from 'react';
import { Indicator, DataPoint, IndicatorDataType, IndicatorStatus, AggregationType } from '../types';
import { EditIcon, DeleteIcon, PlusIcon, CheckCircleIcon, ExclamationCircleIcon, XCircleIcon } from '../constants';
import Button from './ui/Button';
import ProgressBar from './ui/ProgressBar';
import Badge from './ui/Badge';
import { calculateIndicatorMetrics, normalizeIndicatorDataType } from '../utils/mneUtils';
import { accessControl } from '../services/authService';

interface IndicatorCardProps {
  indicator: Indicator;
  dataPoints: DataPoint[];
  onAddDataPoint: (indicator: Indicator) => void;
  onEditIndicator: (indicator: Indicator) => void;
  onDeleteIndicator: (indicatorId: string) => void;
}

const IndicatorCard: React.FC<IndicatorCardProps> = ({ indicator, dataPoints, onAddDataPoint, onEditIndicator, onDeleteIndicator }) => {
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const canMutateIndicator = accessControl.canMutateIndicator();
  const canCollectData = !accessControl.isReadOnly();
  const latestDataPoint = dataPoints
    .filter(dp => dp.indicatorId === indicator.id)
    .sort((a, b) => {
      const timeA = new Date(a.collectionDate).getTime();
      const timeB = new Date(b.collectionDate).getTime();
      return (Number.isFinite(timeB) ? timeB : 0) - (Number.isFinite(timeA) ? timeA : 0);
    })[0];

  const normalizedDataType = normalizeIndicatorDataType(indicator.dataType);
  const metrics = calculateIndicatorMetrics(indicator, latestDataPoint);
  const status = metrics.status;

  const getBadgeColor = (currentStatus: IndicatorStatus) => {
    switch(currentStatus) {
      case IndicatorStatus.ON_TRACK: return 'green';
      case IndicatorStatus.AT_RISK: return 'yellow';
      case IndicatorStatus.OFF_TRACK: return 'red';
      case IndicatorStatus.NO_DATA: return 'gray';
      case IndicatorStatus.NOT_APPLICABLE: return 'blue';
      default: return 'gray';
    }
  };
  
  const getStatusIcon = (currentStatus: IndicatorStatus) => {
    switch(currentStatus) {
      case IndicatorStatus.ON_TRACK: return <CheckCircleIcon />;
      case IndicatorStatus.AT_RISK: return <ExclamationCircleIcon />;
      case IndicatorStatus.OFF_TRACK: return <XCircleIcon />;
      default: return undefined;
    }
  };
  
  const dataTypeBadgeColor = (type: IndicatorDataType) => {
    switch(type) {
      case IndicatorDataType.Numeric: return 'blue';
      case IndicatorDataType.Percentage: return 'teal';
      case IndicatorDataType.Text: return 'purple';
      default: return 'gray';
    }
  };

  const formatMetricValue = (val: string | number | undefined) => {
    if (val === undefined || val === null || val === '') return 'N/A';
    if (typeof val === 'number') return val.toLocaleString();
    if (normalizedDataType !== IndicatorDataType.Text) {
      const parsed = Number(String(val).replace(/,/g, ''));
      if (String(val).trim() !== '' && Number.isFinite(parsed)) {
        return parsed.toLocaleString();
      }
    }
    return String(val);
  };

  const isCalculatedOrAggregated = indicator.calculationFormula || (indicator.aggregationType && indicator.aggregationType !== AggregationType.NONE);

  const actualValueForDisplay = latestDataPoint?.actualValue ?? 'N/A';
  const targetValueForDisplay = indicator.targetValue ?? 'N/A';

  return (
    <div className="bg-white shadow-lg rounded-xl p-6 hover:shadow-xl transition-shadow duration-300 flex flex-col h-full">
      <div className="flex-grow">
        <div className="flex justify-between items-start mb-1">
          <h3 className="text-xl font-semibold text-primary-dark flex-1 mr-2">{indicator.name}</h3>
          <Badge colorScheme={dataTypeBadgeColor(normalizedDataType)} size="sm">{normalizedDataType}</Badge>
        </div>
        <div className="mb-3 flex items-center gap-2 flex-wrap">
             <Badge colorScheme={getBadgeColor(status)} icon={getStatusIcon(status)} size="sm">{status}</Badge>
             {metrics.achievementPercentage !== null && (
               <span className="text-xs font-semibold text-neutral-600">
                 ({metrics.achievementPercentage}% of target)
               </span>
             )}
        </div>

        <p className="text-sm text-neutral-600 mb-1 italic">Unit: {indicator.unitOfMeasure}</p>
        <p className="text-sm text-neutral-600 mb-4 h-12 overflow-y-auto custom-scrollbar">{indicator.description}</p>

        {isCalculatedOrAggregated && (
          <p className="text-xs text-purple-700 bg-purple-100 p-1 rounded mb-2">
            {indicator.calculationFormula ? `Formula: ${indicator.calculationFormula}` : `Aggregates Data (${indicator.aggregationType || AggregationType.NONE})`}
          </p>
        )}

        <div className="mb-4">
          <p className="text-sm font-medium text-neutral-700">
            Target: <span className="font-bold">{formatMetricValue(targetValueForDisplay)}</span> 
            {normalizedDataType === IndicatorDataType.Percentage ? '%' : ''}
          </p>
          {latestDataPoint ? (
            <>
              <p className="text-sm text-neutral-700">
                Actual (Latest): <span className="font-bold">{formatMetricValue(actualValueForDisplay)}</span>
                {normalizedDataType === IndicatorDataType.Percentage ? '%' : ''}
                <span className="text-xs text-neutral-500 ml-2">
                  (as of {new Date(latestDataPoint.collectionDate).toLocaleDateString()})
                </span>
              </p>
              {metrics.calculationNote && (
                <p className="mt-1 text-xs text-neutral-500 italic">{metrics.calculationNote}</p>
              )}
              {latestDataPoint.tags && Object.keys(latestDataPoint.tags).length > 0 && (
                <div className="mt-1 text-xs text-neutral-500">
                  Disaggregated by: {Object.entries(latestDataPoint.tags).map(([key, value]) => `${key}: ${value}`).join(', ')}
                </div>
              )}
            </>
          ) : (
            <p className="text-sm text-neutral-500 italic">No data collected yet.</p>
          )}
        </div>

        {normalizedDataType !== IndicatorDataType.Text && 
         status !== IndicatorStatus.NOT_APPLICABLE && status !== IndicatorStatus.NO_DATA &&
         metrics.achievementPercentage !== null && (
          <div className="mb-3">
            <ProgressBar 
              value={metrics.achievementPercentage} 
              max={100}
              status={status}
            />
          </div>
        )}

        {normalizedDataType !== IndicatorDataType.Text && metrics.appliedThresholds && (
          <p className="text-[11px] text-neutral-500 mb-3 bg-neutral-50 border border-neutral-200 rounded px-2 py-1">
            RAG Rules{metrics.hasCustomThresholds ? '' : ' (Default)'}:{' '}
            <span className="text-red-700 font-medium">&lt;{metrics.appliedThresholds.offTrackLessThan}% Off Track</span>{' · '}
            <span className="text-amber-700 font-medium">&lt;{metrics.appliedThresholds.atRiskLessThan}% At Risk</span>{' · '}
            <span className="text-green-700 font-medium">≥{metrics.appliedThresholds.atRiskLessThan}% On Track</span>
          </p>
        )}
        
        {latestDataPoint?.notes && (
          <div className="mb-4 p-2 bg-neutral-100 rounded">
            <p className="text-xs font-semibold text-neutral-700">Latest Note:</p>
            <p className="text-xs text-neutral-600 italic custom-scrollbar overflow-y-auto h-10">{latestDataPoint.notes}</p>
          </div>
        )}

        {indicator.disaggregationCategories && indicator.disaggregationCategories.length > 0 && (
             <p className="text-xs text-neutral-500 mt-1">Disaggregates by: {indicator.disaggregationCategories.join(', ')}</p>
        )}


      </div> {/* End flex-grow */}

      <div className="flex flex-col sm:flex-row justify-between items-center space-y-2 sm:space-y-0 sm:space-x-2 mt-auto pt-4 border-t border-neutral-200">
        {canCollectData ? (
          <Button 
            variant="primary" 
            size="sm" 
            onClick={() => onAddDataPoint(indicator)}
            leftIcon={<PlusIcon className="w-4 h-4"/>}
            className="w-full sm:w-auto"
          >
            Add Data
          </Button>
        ) : (
          <span className="text-xs text-neutral-400 italic">Read-only access</span>
        )}
        {canMutateIndicator && (
          confirmingDelete ? (
            <div className="flex items-center space-x-2 w-full sm:w-auto justify-end">
              <span className="text-xs text-red-700 font-medium">Delete?</span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setConfirmingDelete(false)}
                className="text-neutral-600"
              >
                Cancel
              </Button>
              <Button
                size="sm"
                onClick={() => { setConfirmingDelete(false); onDeleteIndicator(indicator.id); }}
                className="bg-red-600 hover:bg-red-700 text-white"
              >
                Confirm
              </Button>
            </div>
          ) : (
            <div className="flex space-x-2 w-full sm:w-auto">
              <Button 
                variant="ghost" 
                size="sm" 
                onClick={() => onEditIndicator(indicator)}
                leftIcon={<EditIcon />}
                className="flex-1 sm:flex-initial"
                aria-label="Edit Indicator"
              >
                 Edit
              </Button>
              <Button 
                variant="ghost" 
                size="sm" 
                onClick={() => setConfirmingDelete(true)}
                className="text-red-600 hover:bg-red-100 border-red-300 hover:border-red-500 flex-1 sm:flex-initial"
                leftIcon={<DeleteIcon />}
                aria-label="Delete Indicator"
              >
                Delete
              </Button>
            </div>
          )
        )}
      </div>
    </div>
  );
};

export default IndicatorCard;
