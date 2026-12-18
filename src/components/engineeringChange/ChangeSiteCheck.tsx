import { Alert, Button, Card, Form, Input, Radio, Select, Space, Typography } from 'antd';
import type { ChangeRound, SiteCheck } from '../../types/engineeringChange';
import { allocationLabel } from '../../lib/engineeringChange';
import { roundAffectedMaterials } from '../../../server/shared/engineering-change-content.ts';
import { ChangeMaterialSelect } from './ChangeMaterialSelect';

const required = [{ required: true }];
export function ChangeSiteCheck({ round, changeId, value, department, mismatch }: {
  round: ChangeRound; changeId: string; value?: SiteCheck; department?: string; mismatch: boolean;
}) {
  const form = Form.useFormInstance();
  const materials = roundAffectedMaterials(round);
  const options = round.lines.map((line, index) => ({
    value: index, label: (index + 1) + '. ' + allocationLabel(line, materials) +
      ' · 实存 ' + line.stock + ' · 在制 ' + line.wip + ' · 拟报废 ' + line.scrap,
    disabled: round.reviewers.some(r => r.siteCheck?.lines.some(l => l.linkedLine === index)),
  }));
  const scrap = value?.kind === 'scrap';
  return <>
    <Typography.Text strong>现场物料核实 · {department || '请先选择会签部门'}</Typography.Text>
    {options.map(o => <div key={o.value}>PMC {o.label}{o.disabled && '（已核实）'}</div>)}
    <Form.Item name={['siteCheck', 'kind']} label="本部门是否存在受影响的现场物料或在制品？" rules={required}>
      <Radio.Group><Space orientation="vertical">
        <Radio value="none">无现场物料</Radio>
        <Radio value="keep">有现场物料，无需报废</Radio>
        <Radio value="scrap">有现场物料，需要报废</Radio>
      </Space></Radio.Group>
    </Form.Item>
    {value?.kind && value.kind !== 'none' && <Form.List name={['siteCheck', 'lines']} initialValue={[{}]}>
      {(fields, { add, remove }) => <>
        {fields.map(({ name, key }) => <Card key={key} size="small" title={'现场物料 ' + (name + 1)}
          extra={fields.length > 1 && <Button type="link" onClick={() => remove(name)}>移除</Button>}>
          {scrap && <Form.Item name={[name, 'linkedLine']} label="关联 PMC 明细">
            <Select allowClear placeholder="新增物料留空" options={options} onChange={i => {
              const row = round.lines[i];
              if (!row) return;
              const path = ['siteCheck', 'lines', name];
              form.setFieldValue(path, { ...form.getFieldValue(path), linkedLine: i,
                materials: materials.filter(m => m.id === row.materialId), location: row.warehouse,
                quantity: Number(row.wip) ? row.wip : row.stock, scrap: row.scrap, batch: row.batch });
            }} />
          </Form.Item>}
          <Form.Item name={[name, 'materials']} label="物料" rules={[{ type: 'array', required: true, len: 1, message: '每行选择一种物料' }]}>
            <ChangeMaterialSelect assessmentId={changeId} />
          </Form.Item>
          <Space wrap>
            <Form.Item name={[name, 'location']} label="现场位置" rules={required}><Input maxLength={120} /></Form.Item>
            <Form.Item name={[name, 'batch']} label="批次"><Input maxLength={120} /></Form.Item>
            <Form.Item name={[name, 'quantity']} label="现场数量" rules={required}><Input inputMode="decimal" /></Form.Item>
            {scrap && <Form.Item name={[name, 'scrap']} label="拟报废数量" rules={required}><Input inputMode="decimal" /></Form.Item>}
          </Space>
          <Form.Item name={[name, 'disposition']} label="处置说明" rules={required}><Input maxLength={500} /></Form.Item>
        </Card>)}
        <Button onClick={() => add({})}>新增现场物料</Button>
      </>}
    </Form.List>}
    {mismatch && <Alert type="warning" showIcon title="新增报废或数量、批次不一致，提交后退回 PMC 汇总并重新会签。" />}
  </>;
}
