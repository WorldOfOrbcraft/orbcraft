# 四面体固体动力学

从 `@dajiaohuang/orbcraft/physics/impact-continuum` 导入。长度用 m，时间用 s，节点速度用 m/s，应力用 Pa。见[测试](../../tests/unit/impact-tetra.test.ts)。

1. tetraBlock 将直角网格的每个长方体拆成六个共形四面体，允许逐点初始化速度。
2. seedTetra 接收非结构网格、每单元的材料索引、裂面法向和种子，按参考体积和材料密度集总节点质量。
3. tetraGeometry 在变形后重算形函数梯度、体积和最小高，拒绝反转、退化和错误绕序。
4. tetraGradient 从节点相对速度重建空间速度梯度，斜四面体测试核对仿射场。
5. stepTetra 在半步构型上调用材料点本构，跟踪随体旋转、塑性和不可逆孔隙压实。
6. inspectTetra 将对称应力积分到节点。单轴应力算例检验内部抵消及边界合力。
7. 完全失效单元卸载剪切和拉伸，仍保留压缩压力。部分损伤按内聚包络保留比例缩放。
8. stepTetra 根据波速、局部形变和相对速度限制步长，使用前后两次节点冲量。斜向压缩测试检查线动量和角动量。
9. releaseTetraFaces 显式分离失效单元相邻的共享面，复制断开节点并返回来源索引。测试检查质量、动量、动能和重复调用。
10. integrateTetra 支持断点续算与分帧检查。inspectTetra 分报动能、弹性能、塑性功和压实功。小振幅检验检查减半步长后能量误差降低。

运行 `rtk proxy node tools/offline-impact.mjs docs/impact/tetra.json solid.jsonl`。这是合成材料拉伸实验。命令行只报告可释放面数，不自动断开网格。使用相同配方续算。几何分离后尚无新生裂面接触，压实功、损伤耗散和弹性能不能直接相加作为严格守恒量。常应变四面体未处理近不可压锁死、大形变重网格或裂纹路径的网格依赖。
