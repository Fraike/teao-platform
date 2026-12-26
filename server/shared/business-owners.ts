export const ownerRoles = {
  production: '样品接单与制作', shipment: '样品寄出', review: '样品审核',
  drawings: '图纸维护', standard: '产品标准审核', retirement: '标准停用审核',
};
export type OwnerRole = keyof typeof ownerRoles;
