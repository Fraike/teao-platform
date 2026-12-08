import { useContext, useMemo } from 'react';
import { Button, Empty, Input, Modal } from 'antd';
import { SearchOutlined, UnorderedListOutlined } from '@ant-design/icons';
import { TabPageContext, useTabPage, useTabState } from '../lib/tabPageContext';
import { groupFinishedProductModels, productModelSearchKey } from '../lib/productSeries';
import type { ProductArchive } from '../types/product';
import styles from './FinishedProductModels.module.css';

export function FinishedProductModels({ products }: { products: ProductArchive[] | undefined }) {
  const context = useContext(TabPageContext);
  const { active } = useTabPage();
  const [open, setOpen] = useTabState('products:finished-models:open', false);
  const [search, setSearch] = useTabState('products:finished-models:search', '');
  const categories = useMemo(() => open && products ? groupFinishedProductModels(products) : [], [open, products]);
  const keyword = productModelSearchKey(search);
  const visible = keyword ? categories.map(group => ({
    ...group, models: group.models.filter(model => productModelSearchKey(model).includes(keyword)),
  })).filter(group => group.models.length) : categories;

  function close() {
    setOpen(false);
    setSearch('');
  }

  return <>
    <Button icon={<UnorderedListOutlined />} disabled={!products} onClick={() => setOpen(true)}>成品型号清单</Button>
    <Modal title="成品型号清单" open={active && open} onCancel={close} footer={null}
      getContainer={context?.container || false} width={560} destroyOnHidden>
      <Input allowClear prefix={<SearchOutlined />} aria-label="搜索成品型号" placeholder="搜索型号"
        value={search} onChange={event => setSearch(event.target.value)} />
      <div className={styles.list}>
        {visible.length ? visible.map(group => (
          <section key={group.categoryId} className={styles.category}>
            <h3>{group.category}</h3>
            <ul>{group.models.map(model => <li key={model}>{model}</li>)}</ul>
          </section>
        )) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={keyword ? '没有匹配的成品型号' : '暂无可用成品型号'} />}
      </div>
    </Modal>
  </>;
}
