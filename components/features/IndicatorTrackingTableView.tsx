
import React, { useMemo, useState } from 'react';
import { Indicator, DataPoint, IndicatorDataType, IndicatorStatus } from '../../types';
import { calculateIndicatorMetrics, normalizeIndicatorDataType } from '../../utils/mneUtils';
import ProgressBar from '../ui/ProgressBar';
import Badge from '../ui/Badge';
import { TableCellsIcon, CheckCircleIcon, ExclamationCircleIcon, XCircleIcon } from '../../constants';

interface IndicatorTrackingTableViewProps {
  projectIndicators: Indicator[];
  allDataPoints: DataPoint[];
  activeProjectName: string | undefined;
}

type SortConfig = {
  key: keyof FormattedIndicatorData | null;
  direction: 'ascending' | 'descending';
};

interface FormattedIndicatorData {
  id: string;
  name: string;
  unitOfMeasure: string;
  targetValue: string | number;
  latestActualValue: string | number;
  latestCollectionDate: string;
  latestCollectionTimestamp: number | null;
  status: IndicatorStatus;
  percentageAchieved: number | null; // Null if not applicable
  dataType: IndicatorDataType;
  thresholdsLabel: string;
}


const IndicatorTrackingTableView: React.FC<IndicatorTrackingTableViewProps> = ({ projectIndicators, allDataPoints, activeProjectName }) => {
  const [sortConfig, setSortConfig] = useState<SortConfig>({ key: 'name', direction: 'ascending' });

  const formattedData = useMemo((): FormattedIndicatorData[] => {
    return projectIndicators.map(indicator => {
      const latestDataPoint = allDataPoints
        .filter(dp => dp.indicatorId === indicator.id)
        .sort((a, b) => {
          const timeA = new Date(a.collectionDate).getTime();
          const timeB = new Date(b.collectionDate).getTime();
          return (Number.isFinite(timeB) ? timeB : 0) - (Number.isFinite(timeA) ? timeA : 0);
        })[0];

      const normalizedType = normalizeIndicatorDataType(indicator.dataType);
      const metrics = calculateIndicatorMetrics(indicator, latestDataPoint);
      const latestTimestamp = latestDataPoint ? new Date(latestDataPoint.collectionDate).getTime() : NaN;

      const thresholdsLabel = normalizedType === IndicatorDataType.Text
        ? 'Qualitative'
        : metrics.appliedThresholds
        ? `<${metrics.appliedThresholds.offTrackLessThan}% Red · <${metrics.appliedThresholds.atRiskLessThan}% Amber · ≥${metrics.appliedThresholds.atRiskLessThan}% Green${metrics.hasCustomThresholds ? '' : ' (Default)'}`
        : 'N/A';

      return {
        id: indicator.id,
        name: indicator.name,
        unitOfMeasure: indicator.unitOfMeasure,
        targetValue: indicator.targetValue,
        latestActualValue: latestDataPoint?.actualValue ?? 'N/A',
        latestCollectionDate: latestDataPoint ? new Date(latestDataPoint.collectionDate).toLocaleDateString() : 'N/A',
        latestCollectionTimestamp: Number.isFinite(latestTimestamp) ? latestTimestamp : null,
        status: metrics.status,
        percentageAchieved: metrics.achievementPercentage,
        dataType: normalizedType,
        thresholdsLabel,
      };
    });
  }, [projectIndicators, allDataPoints]);

  const ragSummary = useMemo(() => {
    let onTrack = 0;
    let atRisk = 0;
    let offTrack = 0;
    let noData = 0;
    for (const item of formattedData) {
      if (item.status === IndicatorStatus.ON_TRACK) onTrack++;
      else if (item.status === IndicatorStatus.AT_RISK) atRisk++;
      else if (item.status === IndicatorStatus.OFF_TRACK) offTrack++;
      else noData++;
    }
    return { onTrack, atRisk, offTrack, noData };
  }, [formattedData]);

  const sortedData = useMemo(() => {
    let sortableItems = [...formattedData];
    if (sortConfig.key !== null) {
      sortableItems.sort((a, b) => {
        const valA = a[sortConfig.key!];
        const valB = b[sortConfig.key!];

        let comparison = 0;

        if (sortConfig.key === 'status') {
          const order: IndicatorStatus[] = [
            IndicatorStatus.ON_TRACK,
            IndicatorStatus.AT_RISK,
            IndicatorStatus.OFF_TRACK,
            IndicatorStatus.NO_DATA,
            IndicatorStatus.NOT_APPLICABLE
          ];
          comparison = order.indexOf(valA as IndicatorStatus) - order.indexOf(valB as IndicatorStatus);
        } else if (sortConfig.key === 'latestCollectionDate') {
          if (a.latestCollectionTimestamp === null && b.latestCollectionTimestamp !== null) comparison = 1;
          else if (a.latestCollectionTimestamp !== null && b.latestCollectionTimestamp === null) comparison = -1;
          else if (a.latestCollectionTimestamp === null && b.latestCollectionTimestamp === null) comparison = 0;
          else comparison = (a.latestCollectionTimestamp || 0) - (b.latestCollectionTimestamp || 0);
        } else if (sortConfig.key === 'percentageAchieved') {
          if (valA === null && valB !== null) comparison = -1;
          else if (valA !== null && valB === null) comparison = 1;
          else if (valA === null && valB === null) comparison = 0;
          else if (typeof valA === 'number' && typeof valB === 'number') comparison = valA - valB;
        } else if (typeof valA === 'number' && typeof valB === 'number') {
          comparison = valA - valB;
        } else if (typeof valA === 'string' && typeof valB === 'string') {
          comparison = valA.localeCompare(valB);
        }

        return sortConfig.direction === 'ascending' ? comparison : comparison * -1;
      });
    }
    return sortableItems;
  }, [formattedData, sortConfig]);

  const requestSort = (key: keyof FormattedIndicatorData) => {
    let direction: 'ascending' | 'descending' = 'ascending';
    if (sortConfig.key === key && sortConfig.direction === 'ascending') {
      direction = 'descending';
    }
    setSortConfig({ key, direction });
  };

  const getSortIndicator = (key: keyof FormattedIndicatorData) => {
    if (sortConfig.key === key) {
      return sortConfig.direction === 'ascending' ? '▲' : '▼';
    }
    return '';
  };
  
  const getStatusBadge = (status: IndicatorStatus) => {
    let colorScheme: 'green' | 'yellow' | 'red' | 'gray' | 'blue' = 'gray';
    let icon;
    switch(status) {
      case IndicatorStatus.ON_TRACK: colorScheme = 'green'; icon = <CheckCircleIcon />; break;
      case IndicatorStatus.AT_RISK: colorScheme = 'yellow'; icon = <ExclamationCircleIcon />; break;
      case IndicatorStatus.OFF_TRACK: colorScheme = 'red'; icon = <XCircleIcon />; break;
      case IndicatorStatus.NO_DATA: colorScheme = 'gray'; break;
      case IndicatorStatus.NOT_APPLICABLE: colorScheme = 'blue'; break;
    }
    return <Badge colorScheme={colorScheme} icon={icon}>{status}</Badge>;
  };

  const formatCellValue = (val: string | number, dataType: IndicatorDataType) => {
    if (typeof val === 'number') {
      return `${val.toLocaleString()}${dataType === IndicatorDataType.Percentage ? '%' : ''}`;
    }
    if (dataType !== IndicatorDataType.Text && val !== 'N/A') {
      const parsed = Number(String(val).replace(/,/g, ''));
      if (String(val).trim() !== '' && Number.isFinite(parsed)) {
        return `${parsed.toLocaleString()}${dataType === IndicatorDataType.Percentage ? '%' : ''}`;
      }
    }
    return val;
  };

  if (projectIndicators.length === 0) {
    return (
      <div className="p-6 bg-white rounded-lg shadow-md text-center">
        <p className="text-neutral-600">No indicators defined for this project yet.</p>
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6 bg-white rounded-lg shadow-md">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 mb-6">
        <div>
          <h2 className="text-2xl font-semibold text-primary-dark mb-1 flex items-center">
            <TableCellsIcon className="w-7 h-7 mr-3 text-primary"/>
            Indicator Tracking Table
          </h2>
          {activeProjectName && <p className="text-md text-neutral-600">Project: {activeProjectName}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
          <Badge colorScheme="green" icon={<CheckCircleIcon />} size="sm">On Track: {ragSummary.onTrack}</Badge>
          <Badge colorScheme="yellow" icon={<ExclamationCircleIcon />} size="sm">At Risk: {ragSummary.atRisk}</Badge>
          <Badge colorScheme="red" icon={<XCircleIcon />} size="sm">Off Track: {ragSummary.offTrack}</Badge>
          {ragSummary.noData > 0 && (
            <Badge colorScheme="gray" size="sm">No Data: {ragSummary.noData}</Badge>
          )}
        </div>
      </div>
      
      <div className="overflow-x-auto custom-scrollbar">
        <table className="min-w-full divide-y divide-neutral-200 border border-neutral-200">
          <thead className="bg-neutral-50">
            <tr>
              {([
                { key: 'name', label: 'Indicator Name' },
                { key: 'unitOfMeasure', label: 'Unit' },
                { key: 'targetValue', label: 'Target' },
                { key: 'latestActualValue', label: 'Actual' },
                { key: 'latestCollectionDate', label: 'Date' },
                { key: 'status', label: 'Status' },
                { key: 'percentageAchieved', label: '% Achieved' }
              ] as {key: keyof FormattedIndicatorData, label: string}[]).map(header => (
                <th
                  key={header.key}
                  scope="col"
                  onClick={() => requestSort(header.key)}
                  className="px-4 py-3 text-left text-xs font-medium text-neutral-500 uppercase tracking-wider cursor-pointer hover:bg-neutral-100"
                >
                  {header.label} {getSortIndicator(header.key)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="bg-white divide-y divide-neutral-200">
            {sortedData.map((item) => (
              <tr key={item.id} className="hover:bg-neutral-50 transition-colors">
                <td className="px-4 py-3 whitespace-normal text-sm font-medium text-neutral-900 max-w-xs">
                  <div>{item.name}</div>
                  {item.dataType !== IndicatorDataType.Text && (
                    <div className="text-[11px] font-normal text-neutral-500 mt-0.5">
                      Thresholds: {item.thresholdsLabel}
                    </div>
                  )}
                </td>
                <td className="px-4 py-3 whitespace-nowrap text-sm text-neutral-500">{item.unitOfMeasure}</td>
                <td className="px-4 py-3 whitespace-nowrap text-sm text-neutral-500 text-right">{formatCellValue(item.targetValue, item.dataType)}</td>
                <td className="px-4 py-3 whitespace-nowrap text-sm text-neutral-500 text-right">{formatCellValue(item.latestActualValue, item.dataType)}</td>
                <td className="px-4 py-3 whitespace-nowrap text-sm text-neutral-500">{item.latestCollectionDate}</td>
                <td className="px-4 py-3 whitespace-nowrap text-sm">{getStatusBadge(item.status)}</td>
                <td className="px-4 py-3 whitespace-nowrap text-sm text-neutral-500 min-w-[130px]">
                  {item.percentageAchieved !== null && item.status !== IndicatorStatus.NOT_APPLICABLE && item.status !== IndicatorStatus.NO_DATA && item.dataType !== IndicatorDataType.Text ? (
                    <ProgressBar 
                        value={item.percentageAchieved} 
                        max={100}
                        status={item.status} 
                    />
                  ) : (
                    <span className="text-neutral-400">N/A</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default IndicatorTrackingTableView;
