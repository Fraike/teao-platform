import { Card, Descriptions, Typography } from 'antd';
import { automationTimeLabel } from '../../lib/automationDisplay';
import type { AutomationResponse } from '../../types/automationData';

function signal(value: boolean | null) {
  return value === null ? '未知' : value ? '开' : '关';
}

function limitLabel(lower: number | null, upper: number | null) {
  return lower != null && upper != null && lower <= upper ? lower + '–' + upper : '范围未知';
}

export function AutomationDeviceCard({ device }: { device: AutomationResponse['device'] }) {
  const { snapshot, state } = device;
  return (
    <Card size="small" title="设备信号与力值范围">
      {snapshot && (
        <Descriptions size="small" column={{ xs: 1, sm: 2 }}>
          <Descriptions.Item label="启动">{signal(snapshot.started)}</Descriptions.Item>
          <Descriptions.Item label="急停">{signal(snapshot.emergency)}</Descriptions.Item>
          <Descriptions.Item label="测试中">{signal(snapshot.testing)}</Descriptions.Item>
          <Descriptions.Item label="待机中">{signal(snapshot.standby)}</Descriptions.Item>
          <Descriptions.Item label="运行/暂停信号值">{snapshot.runPause ?? '未知'}</Descriptions.Item>
          <Descriptions.Item label="设备周期">{snapshot.cycle ?? '未知'}</Descriptions.Item>
          <Descriptions.Item label="绿灯">{signal(snapshot.lights[0])}</Descriptions.Item>
          <Descriptions.Item label="黄灯">{signal(snapshot.lights[1])}</Descriptions.Item>
          <Descriptions.Item label="红灯">{signal(snapshot.lights[2])}</Descriptions.Item>
          {snapshot.limits.map(({ lower, upper }, index) => (
            <Descriptions.Item key={index} label={(index + 1) + '号位 OK 范围'}>
              <Typography.Text strong>{limitLabel(lower, upper)}</Typography.Text>
            </Descriptions.Item>
          ))}
          <Descriptions.Item label="状态采集时间">
            {automationTimeLabel(snapshot.time)}
          </Descriptions.Item>
        </Descriptions>
      )}
      <Typography.Text type="secondary">
        {!snapshot ? '等待设备信号。' : state === 'stale' ? '以下次成功采集的状态为准。' : '设备信号每 5 分钟采集，力值范围使用设备原值。'}
      </Typography.Text>
    </Card>
  );
}
